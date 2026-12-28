// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {
    Currency,
    PoolId,
    PoolKey,
    ModifyLiquidityParams,
    SwapParams,
    BalanceDelta,
    BeforeSwapDelta,
    IHooks,
    V4HookFlags,
    V4PoolIdLibrary,
    V4DeltaLibrary
} from "./interfaces/IV4PoolManagerMinimal.sol";
import {IOKPadV2Hook} from "./interfaces/IOKPadV2Hook.sol";

interface IV1DividendPoolProbe {
    function isTrackedAsset(address asset) external view returns (bool);
    function feeRouter() external view returns (address);
    function launchFactory() external view returns (address);
}

interface IV1FeeRouterProbe {
    function creatorFeesQuote(address recipient, address asset) external view returns (uint256);
}

interface IV1LaunchFactoryProbe {
    function quoteOf(address token) external view returns (address);
    function wokb() external view returns (address);
}

/// @title OKPadV2Hook
/// @notice Native OKPad V2 Uniswap V4 launchpad hook for X Layer Mainnet (196).
/// @dev Enforces permanent LP lock, optional immutable Anti-Sniper Opening Fee Decay
///      (up to 99% opening fee decaying linearly to 1% base fee over 5..120 seconds, or disabled
///      for flat 1% from block 1), selectable preset decay windows (Off / 3s / 20s / 60s),
///      up to 32 immutable snipe-exempt wallets per pool, modular Anti-MEV / Auto-Burn / Deepen-LP
///      toggles, split buy/sell tax capped at 5% each, and exact 70/10/20 fee accounting with
///      binary Holder Dividends support.
contract OKPadV2Hook is IOKPadV2Hook, ReentrancyGuard {
    using SafeERC20 for IERC20;
    using V4PoolIdLibrary for PoolKey;

    address public constant DEAD_ADDRESS = 0x000000000000000000000000000000000000dEaD;

    uint256 public constant MAX_EXEMPT_WALLETS = 32;
    uint16 public constant MAX_TAX_BPS = 500; // 5.00%
    uint16 public constant MAX_PARTNER_FEE_BPS = 500; // up to 5.00% of distributable fees (carved from 10% treasury)
    uint16 public constant MAX_MODULE_ALLOCATION_BPS = 5_000; // autoBurnBps + deepenLpBps <= 50%
    uint24 public constant MAX_LAUNCH_FEE_PIPS = 500_000; // 50.00% in Uniswap V4 pips (1e-6) for preset modes
    uint24 public constant MAX_BASE_FEE_PIPS = 100_000; // 10.00% in Uniswap V4 pips (1e-6)

    // Anti-Sniper Opening Fee Decay immutable safety bounds
    uint16 public constant BASE_FEE_BPS = 100; // 1.00% standard base fee
    uint24 public constant BASE_FEE_PIPS = 10_000; // 1.00% in Uniswap V4 pips (1e-6)
    uint16 public constant MAX_OPENING_FEE_BPS = 9_900; // 99.00% hard cap (990,000 pips < V4 1,000,000 max)
    uint64 public constant MIN_DECAY_DURATION = 5; // 5 seconds minimum decay window
    uint64 public constant MAX_DECAY_DURATION = 120; // 120 seconds maximum decay window (prevents honeypots)
    uint256 public constant BPS_TO_PIPS = 100; // 1 bps (1e-4) = 100 pips (1e-6)

    uint256 public constant BPS_DENOMINATOR = 10_000;
    uint256 public constant PIPS_DENOMINATOR = 1_000_000;
    uint256 public constant CREATOR_BPS = 7_000; // 70%
    uint256 public constant TREASURY_BPS = 1_000; // 10%
    uint256 public constant BUYBACK_BPS = 2_000; // 20%

    uint64 public constant ANTI_SNIPE_FAST_DURATION = 3;
    uint64 public constant ANTI_SNIPE_MEDIUM_DURATION = 20;
    uint64 public constant ANTI_SNIPE_SLOW_DURATION = 60;
    uint64 public constant ANTI_MEV_DEFAULT_WINDOW = 60;
    uint256 public constant ANTI_MEV_FALLBACK_REFERENCE = 1_000_000 ether;

    uint8 public constant MODULE_ANTI_MEV = 1 << 0;
    uint8 public constant MODULE_AUTO_BURN = 1 << 1;
    uint8 public constant MODULE_DEEPEN_LP = 1 << 2;

    address public immutable poolManager;
    address public immutable treasury;
    address public immutable buybackVault;
    address public immutable deployer;

    address public factory;
    bool public factoryLocked;

    mapping(PoolId => PoolConfig) private _poolConfigs;
    mapping(PoolId => AntiSniperConfig) private _antiSniperConfigs;
    mapping(PoolId => PoolFeeAccounting) private _poolAccounting;
    mapping(PoolId => mapping(address => bool)) private _exemptWallets;
    mapping(PoolId => uint256) private _exemptWalletCounts;
    mapping(PoolId => mapping(address => uint256)) private _lastSwapBlock;
    mapping(address => bool) public trustedRouters;

    // Claimable ERC-20 fee balances per (poolId, asset)
    mapping(PoolId => mapping(address => uint256)) public claimableCreator;
    mapping(PoolId => mapping(address => uint256)) public claimableTreasury;
    mapping(PoolId => mapping(address => uint256)) public claimablePartner;
    mapping(PoolId => mapping(address => uint256)) public claimableBuyback;
    mapping(PoolId => mapping(address => uint256)) public claimableDeepenLp;

    error ZeroAddress();
    error OnlyPoolManager();
    error OnlyFactory();
    error OnlyDeployer();
    error FactoryAlreadyLocked();
    error PoolAlreadyRegistered();
    error PoolNotRegistered();
    error PoolAlreadyInitialized();
    error PoolNotInitialized();
    error PermanentLpLock();
    error HookNotImplemented();
    error TooManyExemptWallets();
    error TaxExceedsCap();
    error InvalidFeeConfig();
    error InvalidAntiSniperConfig();
    error InvalidAntiSniperFee();
    error InvalidAntiSniperDuration();
    error InvalidModuleConfig();
    error InvalidPartnerConfig();
    error AntiMevSameBlockThrottle();
    error AntiMevMaxSwapExceeded();
    error UnauthorizedClaim();
    error NothingToClaim();
    error ZeroAmount();
    error UnsupportedDividendRewardAsset();

    event TrustedRouterUpdated(address indexed router, bool trusted);

    modifier onlyPoolManager() {
        if (msg.sender != poolManager) revert OnlyPoolManager();
        _;
    }

    modifier onlyFactory() {
        if (msg.sender != factory) revert OnlyFactory();
        _;
    }

    constructor(address poolManager_, address treasury_, address buybackVault_, address factory_) {
        if (poolManager_ == address(0) || treasury_ == address(0) || buybackVault_ == address(0)) {
            revert ZeroAddress();
        }
        poolManager = poolManager_;
        treasury = treasury_;
        buybackVault = buybackVault_;
        deployer = msg.sender;

        if (factory_ != address(0)) {
            factory = factory_;
            factoryLocked = true;
        }
    }

    /// @notice One-time wiring of OKPadV2Factory when hook is deployed via CREATE2 first.
    function setFactory(address factory_) external {
        if (msg.sender != deployer) revert OnlyDeployer();
        if (factoryLocked) revert FactoryAlreadyLocked();
        if (factory_ == address(0)) revert ZeroAddress();
        factory = factory_;
        factoryLocked = true;
    }

    /// @notice Configures trusted router contracts permitted to forward end-user attribution in hookData.
    function setTrustedRouter(address router, bool trusted) external {
        if (msg.sender != deployer) revert OnlyDeployer();
        if (router == address(0)) revert ZeroAddress();
        trustedRouters[router] = trusted;
        emit TrustedRouterUpdated(router, trusted);
    }

    /// @inheritdoc IOKPadV2Hook
    function registerPool(RegisterPoolParams calldata params) external onlyFactory {
        _registerPoolCore(params, false, AntiSniperParams({enabled: false, openingFeeBps: 0, decayDurationSeconds: 0}));
    }

    /// @inheritdoc IOKPadV2Hook
    function registerPoolWithAntiSniper(RegisterPoolParams calldata params, AntiSniperParams calldata antiSniper)
        external
        onlyFactory
    {
        _registerPoolCore(params, true, antiSniper);
    }

    function _registerPoolCore(
        RegisterPoolParams calldata params,
        bool hasCustomAntiSniper,
        AntiSniperParams memory antiSniper
    ) internal {
        PoolConfig storage cfg = _poolConfigs[params.poolId];
        if (cfg.registered) revert PoolAlreadyRegistered();

        if (
            params.launchToken == address(0) || params.quoteToken == address(0) || params.creator == address(0)
                || params.feeRecipient == address(0)
        ) {
            revert ZeroAddress();
        }
        if (params.buyTaxBps > MAX_TAX_BPS || params.sellTaxBps > MAX_TAX_BPS) {
            revert TaxExceedsCap();
        }

        uint24 resolvedBaseFeePips;
        uint24 resolvedLaunchFeePips;

        if (hasCustomAntiSniper) {
            // Prevent ambiguous dual-mode configuration between preset AntiSnipeMode and custom AntiSniperParams.
            if (params.antiSnipeMode != AntiSnipeMode.Off) {
                revert InvalidAntiSniperConfig();
            }
            if (params.baseFeePips != 0 && params.baseFeePips != BASE_FEE_PIPS) {
                revert InvalidFeeConfig();
            }
            resolvedBaseFeePips = BASE_FEE_PIPS;

            if (antiSniper.enabled) {
                if (antiSniper.openingFeeBps < BASE_FEE_BPS || antiSniper.openingFeeBps > MAX_OPENING_FEE_BPS) {
                    revert InvalidAntiSniperFee();
                }
                if (
                    antiSniper.decayDurationSeconds < MIN_DECAY_DURATION
                        || antiSniper.decayDurationSeconds > MAX_DECAY_DURATION
                ) {
                    revert InvalidAntiSniperDuration();
                }

                resolvedLaunchFeePips = uint24(uint256(antiSniper.openingFeeBps) * BPS_TO_PIPS);
                _antiSniperConfigs[params.poolId] = AntiSniperConfig({
                    enabled: true,
                    openingFeeBps: antiSniper.openingFeeBps,
                    baseFeeBps: BASE_FEE_BPS,
                    decayDurationSeconds: antiSniper.decayDurationSeconds,
                    launchTimestamp: 0,
                    decayEndTimestamp: 0
                });

                emit AntiSniperConfigured(
                    params.poolId, true, antiSniper.openingFeeBps, BASE_FEE_BPS, antiSniper.decayDurationSeconds
                );
            } else {
                if (antiSniper.openingFeeBps != 0 || antiSniper.decayDurationSeconds != 0) {
                    revert InvalidAntiSniperConfig();
                }

                resolvedLaunchFeePips = BASE_FEE_PIPS;
                _antiSniperConfigs[params.poolId] = AntiSniperConfig({
                    enabled: false,
                    openingFeeBps: BASE_FEE_BPS,
                    baseFeeBps: BASE_FEE_BPS,
                    decayDurationSeconds: 0,
                    launchTimestamp: 0,
                    decayEndTimestamp: 0
                });

                emit AntiSniperConfigured(params.poolId, false, BASE_FEE_BPS, BASE_FEE_BPS, 0);
            }
        } else {
            if (params.baseFeePips > MAX_BASE_FEE_PIPS || params.launchFeePips > MAX_LAUNCH_FEE_PIPS) {
                revert InvalidFeeConfig();
            }
            if (params.antiSnipeMode != AntiSnipeMode.Off && params.launchFeePips < params.baseFeePips) {
                revert InvalidFeeConfig();
            }
            resolvedBaseFeePips = params.baseFeePips;
            resolvedLaunchFeePips =
                params.antiSnipeMode == AntiSnipeMode.Off ? params.baseFeePips : params.launchFeePips;

            _antiSniperConfigs[params.poolId] = AntiSniperConfig({
                enabled: false,
                openingFeeBps: uint16(resolvedLaunchFeePips / BPS_TO_PIPS),
                baseFeeBps: uint16(resolvedBaseFeePips / BPS_TO_PIPS),
                decayDurationSeconds: 0,
                launchTimestamp: 0,
                decayEndTimestamp: 0
            });
        }

        if (params.partnerFeeBps > MAX_PARTNER_FEE_BPS) {
            revert InvalidPartnerConfig();
        }
        if (params.partnerFeeBps > 0 && params.partnerFeeRecipient == address(0)) {
            revert InvalidPartnerConfig();
        }
        if (params.exemptWallets.length > MAX_EXEMPT_WALLETS) {
            revert TooManyExemptWallets();
        }

        uint8 flags = encodeModuleFlags(params.modules);
        uint16 burnBps = params.modules.autoBurn ? params.modules.autoBurnBps : 0;
        uint16 deepenBps = params.modules.deepenLp ? params.modules.deepenLpBps : 0;
        uint16 mevMaxSwapBps = params.modules.antiMev ? params.modules.antiMevMaxSwapBps : 0;

        if (uint256(burnBps) + uint256(deepenBps) > MAX_MODULE_ALLOCATION_BPS) {
            revert InvalidModuleConfig();
        }
        if (params.modules.antiMev && (mevMaxSwapBps == 0 || mevMaxSwapBps > BPS_DENOMINATOR)) {
            revert InvalidModuleConfig();
        }

        cfg.launchToken = params.launchToken;
        cfg.quoteToken = params.quoteToken;
        cfg.creator = params.creator;
        cfg.feeRecipient = params.feeRecipient;
        cfg.partnerFeeRecipient = params.partnerFeeRecipient;
        cfg.partnerFeeBps = params.partnerFeeBps;
        cfg.buyTaxBps = params.buyTaxBps;
        cfg.sellTaxBps = params.sellTaxBps;
        cfg.baseFeePips = resolvedBaseFeePips;
        cfg.launchFeePips = resolvedLaunchFeePips;
        cfg.antiSnipeMode = params.antiSnipeMode;
        cfg.holderDividendsEnabled = params.holderDividendsEnabled;
        cfg.registered = true;
        cfg.moduleFlags = flags;
        cfg.autoBurnBps = burnBps;
        cfg.deepenLpBps = deepenBps;
        cfg.antiMevMaxSwapBps = mevMaxSwapBps;

        uint256 added;
        uint256 len = params.exemptWallets.length;
        for (uint256 i = 0; i < len; i++) {
            address w = params.exemptWallets[i];
            if (w == address(0)) revert ZeroAddress();
            if (!_exemptWallets[params.poolId][w]) {
                _exemptWallets[params.poolId][w] = true;
                added++;
            }
        }
        _exemptWalletCounts[params.poolId] = added;

        emit PoolRegistered(
            params.poolId,
            params.launchToken,
            params.feeRecipient,
            params.antiSnipeMode,
            flags,
            params.holderDividendsEnabled
        );
    }

    // -------------------------------------------------------------------------
    // Uniswap V4 IHooks Callbacks
    // -------------------------------------------------------------------------

    function beforeInitialize(address, PoolKey calldata key, uint160)
        external
        override
        onlyPoolManager
        returns (bytes4)
    {
        PoolId poolId = key.toId();
        PoolConfig storage cfg = _poolConfigs[poolId];
        if (!cfg.registered) revert PoolNotRegistered();
        if (cfg.initialized) revert PoolAlreadyInitialized();

        uint64 ts = uint64(block.timestamp);
        cfg.launchTimestamp = ts;
        cfg.initialized = true;

        AntiSniperConfig storage asc = _antiSniperConfigs[poolId];
        asc.launchTimestamp = ts;
        asc.decayEndTimestamp = asc.enabled ? ts + asc.decayDurationSeconds : ts;

        emit PoolInitialized(poolId, ts);
        return IHooks.beforeInitialize.selector;
    }

    function beforeRemoveLiquidity(address, PoolKey calldata, ModifyLiquidityParams calldata, bytes calldata)
        external
        view
        override
        onlyPoolManager
        returns (bytes4)
    {
        revert PermanentLpLock();
    }

    function beforeSwap(address sender, PoolKey calldata key, SwapParams calldata, bytes calldata hookData)
        external
        override
        onlyPoolManager
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        PoolId poolId = key.toId();
        PoolConfig storage cfg = _poolConfigs[poolId];
        if (!cfg.initialized) revert PoolNotInitialized();

        address trader = _resolveTrader(sender, hookData);
        bool exempt = _exemptWallets[poolId][trader];

        if ((cfg.moduleFlags & MODULE_ANTI_MEV) != 0 && !exempt) {
            AntiSniperConfig storage asc = _antiSniperConfigs[poolId];
            uint64 window = asc.enabled ? asc.decayDurationSeconds : antiMevWindow(cfg.antiSnipeMode);
            if (block.timestamp < uint256(cfg.launchTimestamp) + uint256(window)) {
                if (_lastSwapBlock[poolId][trader] == block.number) {
                    revert AntiMevSameBlockThrottle();
                }
                _lastSwapBlock[poolId][trader] = block.number;
            }
        }

        uint24 effectiveFee = quoteEffectiveFeePips(poolId, trader, block.timestamp);
        return (IHooks.beforeSwap.selector, V4DeltaLibrary.ZERO_BEFORE_SWAP_DELTA, effectiveFee | V4HookFlags.OVERRIDE_FEE_FLAG);
    }

    function afterSwap(
        address sender,
        PoolKey calldata key,
        SwapParams calldata params,
        BalanceDelta delta,
        bytes calldata hookData
    ) external override onlyPoolManager returns (bytes4, int128) {
        PoolId poolId = key.toId();
        PoolConfig storage cfg = _poolConfigs[poolId];
        if (!cfg.initialized) revert PoolNotInitialized();

        address trader = _resolveTrader(sender, hookData);
        bool exempt = _exemptWallets[poolId][trader];

        // Enforce Anti-MEV max-swap cap against the actual launch-token leg of BalanceDelta
        // so 6-decimal quotes (e.g. USDC) and 18-decimal launch tokens are never unit-mismatched.
        if ((cfg.moduleFlags & MODULE_ANTI_MEV) != 0 && !exempt) {
            AntiSniperConfig storage asc = _antiSniperConfigs[poolId];
            uint64 window = asc.enabled ? asc.decayDurationSeconds : antiMevWindow(cfg.antiSnipeMode);
            if (block.timestamp < uint256(cfg.launchTimestamp) + uint256(window)) {
                uint256 launchTokenAmount = _extractLaunchTokenDelta(cfg.launchToken, key, delta);
                uint256 refCap = _antiMevReferenceCap(cfg.launchToken);
                uint256 maxAllowed = (refCap * cfg.antiMevMaxSwapBps) / BPS_DENOMINATOR;
                if (maxAllowed > 0 && launchTokenAmount > maxAllowed) {
                    revert AntiMevMaxSwapExceeded();
                }
            }
        }

        bool isBuy = _isBuySwap(cfg.launchToken, key, params.zeroForOne);
        uint16 taxBps = isBuy ? cfg.buyTaxBps : cfg.sellTaxBps;
        uint24 effectiveFeePips = quoteEffectiveFeePips(poolId, trader, block.timestamp);

        uint256 notional = _extractQuoteNotional(cfg.quoteToken, key, delta, params.amountSpecified);
        uint256 lpFeePart = (notional * effectiveFeePips) / PIPS_DENOMINATOR;
        uint256 taxFeePart = (notional * taxBps) / BPS_DENOMINATOR;
        uint256 totalFee = lpFeePart + taxFeePart;

        // NOTE: Do NOT call _accrueFeeAccounting here; afterSwap returns 0 delta and does not
        // pull ERC-20 tokens from PoolManager. _poolAccounting is updated exclusively by
        // depositAndAccrueFee when real tokens enter this contract, preventing phantom fees
        // and double-counting.
        emit SwapProcessed(poolId, trader, isBuy, taxBps, effectiveFeePips, totalFee);
        return (IHooks.afterSwap.selector, 0);
    }

    // Unimplemented callbacks (corresponding permission bits are 0)
    function afterInitialize(address, PoolKey calldata, uint160, int24) external pure override returns (bytes4) {
        revert HookNotImplemented();
    }

    function beforeAddLiquidity(address, PoolKey calldata, ModifyLiquidityParams calldata, bytes calldata)
        external
        pure
        override
        returns (bytes4)
    {
        revert HookNotImplemented();
    }

    function afterAddLiquidity(
        address,
        PoolKey calldata,
        ModifyLiquidityParams calldata,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) external pure override returns (bytes4, BalanceDelta) {
        revert HookNotImplemented();
    }

    function afterRemoveLiquidity(
        address,
        PoolKey calldata,
        ModifyLiquidityParams calldata,
        BalanceDelta,
        BalanceDelta,
        bytes calldata
    ) external pure override returns (bytes4, BalanceDelta) {
        revert HookNotImplemented();
    }

    function beforeDonate(address, PoolKey calldata, uint256, uint256, bytes calldata)
        external
        pure
        override
        returns (bytes4)
    {
        revert HookNotImplemented();
    }

    function afterDonate(address, PoolKey calldata, uint256, uint256, bytes calldata)
        external
        pure
        override
        returns (bytes4)
    {
        revert HookNotImplemented();
    }

    // -------------------------------------------------------------------------
    // Fee Settlement & Claims (70/10/20 + Binary Holder Dividends + Modules)
    // -------------------------------------------------------------------------

    /// @inheritdoc IOKPadV2Hook
    function depositAndAccrueFee(PoolId poolId, address asset, uint256 amount) external nonReentrant {
        if (asset == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();

        PoolConfig storage cfg = _poolConfigs[poolId];
        if (!cfg.initialized) revert PoolNotInitialized();

        uint256 balBefore = IERC20(asset).balanceOf(address(this));
        IERC20(asset).safeTransferFrom(msg.sender, address(this), amount);
        uint256 received = IERC20(asset).balanceOf(address(this)) - balBefore;
        if (received == 0) revert ZeroAmount();

        (
            uint256 creatorShare,
            uint256 treasuryShare,
            uint256 partnerShare,
            uint256 buybackShare,
            uint256 burnShare,
            uint256 deepenShare
        ) = _accrueFeeAccounting(poolId, cfg, received);

        claimableCreator[poolId][asset] += creatorShare;
        claimableTreasury[poolId][asset] += treasuryShare;
        claimablePartner[poolId][asset] += partnerShare;
        claimableBuyback[poolId][asset] += buybackShare;
        claimableDeepenLp[poolId][asset] += deepenShare;

        if (burnShare > 0) {
            IERC20(asset).safeTransfer(DEAD_ADDRESS, burnShare);
            emit AutoBurnExecuted(poolId, asset, burnShare);
        }
    }

    function claimCreatorFees(PoolId poolId, address asset) external nonReentrant returns (uint256 amount) {
        PoolConfig storage cfg = _poolConfigs[poolId];
        if (!cfg.initialized) revert PoolNotInitialized();
        if (!cfg.holderDividendsEnabled && msg.sender != cfg.feeRecipient && msg.sender != cfg.creator) {
            revert UnauthorizedClaim();
        }

        amount = claimableCreator[poolId][asset];
        if (amount == 0) revert NothingToClaim();
        if (cfg.holderDividendsEnabled && !isDividendRecipientCompatible(cfg.feeRecipient, cfg.launchToken, asset)) {
            revert UnsupportedDividendRewardAsset();
        }
        claimableCreator[poolId][asset] = 0;

        IERC20(asset).safeTransfer(cfg.feeRecipient, amount);
        emit FeesClaimed(poolId, cfg.feeRecipient, asset, amount);
    }

    function claimTreasuryFees(PoolId poolId, address asset) external nonReentrant returns (uint256 amount) {
        if (msg.sender != treasury) revert UnauthorizedClaim();

        amount = claimableTreasury[poolId][asset];
        if (amount == 0) revert NothingToClaim();
        claimableTreasury[poolId][asset] = 0;

        IERC20(asset).safeTransfer(treasury, amount);
        emit FeesClaimed(poolId, treasury, asset, amount);
    }

    function claimPartnerFees(PoolId poolId, address asset) external nonReentrant returns (uint256 amount) {
        PoolConfig storage cfg = _poolConfigs[poolId];
        if (!cfg.initialized) revert PoolNotInitialized();
        if (cfg.partnerFeeRecipient == address(0) || msg.sender != cfg.partnerFeeRecipient) {
            revert UnauthorizedClaim();
        }

        amount = claimablePartner[poolId][asset];
        if (amount == 0) revert NothingToClaim();
        claimablePartner[poolId][asset] = 0;

        IERC20(asset).safeTransfer(cfg.partnerFeeRecipient, amount);
        emit FeesClaimed(poolId, cfg.partnerFeeRecipient, asset, amount);
    }

    function claimBuybackFees(PoolId poolId, address asset) external nonReentrant returns (uint256 amount) {
        if (msg.sender != buybackVault) revert UnauthorizedClaim();

        amount = claimableBuyback[poolId][asset];
        if (amount == 0) revert NothingToClaim();
        claimableBuyback[poolId][asset] = 0;

        IERC20(asset).safeTransfer(buybackVault, amount);
        emit FeesClaimed(poolId, buybackVault, asset, amount);
    }

    function claimDeepenLpFees(PoolId poolId, address asset) external nonReentrant returns (uint256 amount) {
        if (msg.sender != buybackVault && msg.sender != treasury) revert UnauthorizedClaim();

        amount = claimableDeepenLp[poolId][asset];
        if (amount == 0) revert NothingToClaim();
        claimableDeepenLp[poolId][asset] = 0;

        IERC20(asset).safeTransfer(msg.sender, amount);
        emit FeesClaimed(poolId, msg.sender, asset, amount);
    }

    // -------------------------------------------------------------------------
    // View & Pure Helpers
    // -------------------------------------------------------------------------

    function getPoolConfig(PoolId poolId) external view override returns (PoolConfig memory) {
        return _poolConfigs[poolId];
    }

    /// @inheritdoc IOKPadV2Hook
    function getAntiSniperConfig(PoolId poolId) external view override returns (AntiSniperConfig memory) {
        if (!_poolConfigs[poolId].registered) revert PoolNotRegistered();
        return _antiSniperConfigs[poolId];
    }

    /// @inheritdoc IOKPadV2Hook
    function currentSwapFeeBps(PoolId poolId) external view override returns (uint16) {
        return quoteAntiSniperFeeBps(poolId, block.timestamp);
    }

    /// @inheritdoc IOKPadV2Hook
    function quoteAntiSniperFeeBps(PoolId poolId, uint256 timestamp) public view override returns (uint16) {
        PoolConfig storage cfg = _poolConfigs[poolId];
        if (!cfg.registered) revert PoolNotRegistered();

        AntiSniperConfig storage asc = _antiSniperConfigs[poolId];
        if (!cfg.initialized) {
            return uint16(cfg.baseFeePips / BPS_TO_PIPS);
        }

        if (asc.enabled) {
            return computeAntiSniperFeeBps(asc.openingFeeBps, asc.decayDurationSeconds, asc.launchTimestamp, timestamp);
        }

        if (cfg.antiSnipeMode != AntiSnipeMode.Off) {
            return uint16(quoteEffectiveFeePips(poolId, address(0), timestamp) / BPS_TO_PIPS);
        }

        return uint16(cfg.baseFeePips / BPS_TO_PIPS);
    }

    /// @inheritdoc IOKPadV2Hook
    /// @dev Monotonic linear decay from `openingFeeBps` down to `BASE_FEE_BPS` (100 bps = 1%)
    ///      over [launchTimestamp, launchTimestamp + decayDurationSeconds]:
    ///      - elapsed == 0: openingFeeBps
    ///      - 0 < elapsed < decayDuration: openingFeeBps - ((openingFeeBps - BASE_FEE_BPS) * elapsed) / decayDuration
    ///      - elapsed >= decayDuration: BASE_FEE_BPS forever
    function computeAntiSniperFeeBps(
        uint16 openingFeeBps,
        uint64 decayDurationSeconds,
        uint64 launchTimestamp,
        uint256 currentTimestamp
    ) public pure override returns (uint16) {
        if (openingFeeBps <= BASE_FEE_BPS || decayDurationSeconds == 0) {
            return BASE_FEE_BPS;
        }
        if (currentTimestamp <= uint256(launchTimestamp)) {
            return openingFeeBps;
        }

        uint256 elapsed = currentTimestamp - uint256(launchTimestamp);
        if (elapsed >= uint256(decayDurationSeconds)) {
            return BASE_FEE_BPS;
        }

        uint256 drop = (uint256(openingFeeBps - BASE_FEE_BPS) * elapsed) / uint256(decayDurationSeconds);
        return uint16(uint256(openingFeeBps) - drop);
    }

    /// @inheritdoc IOKPadV2Hook
    function antiSniperTimeRemaining(PoolId poolId) external view override returns (uint64) {
        PoolConfig storage cfg = _poolConfigs[poolId];
        if (!cfg.registered) revert PoolNotRegistered();

        AntiSniperConfig storage asc = _antiSniperConfigs[poolId];
        if (!asc.enabled || !cfg.initialized || block.timestamp >= asc.decayEndTimestamp) {
            return 0;
        }
        return uint64(asc.decayEndTimestamp - uint64(block.timestamp));
    }

    function getPoolAccounting(PoolId poolId) external view override returns (PoolFeeAccounting memory) {
        return _poolAccounting[poolId];
    }

    function isSnipeExempt(PoolId poolId, address wallet) external view override returns (bool) {
        return _exemptWallets[poolId][wallet];
    }

    function exemptWalletCount(PoolId poolId) external view override returns (uint256) {
        return _exemptWalletCounts[poolId];
    }

    function antiSnipeDuration(AntiSnipeMode mode) public pure override returns (uint64) {
        if (mode == AntiSnipeMode.Fast3s) return ANTI_SNIPE_FAST_DURATION;
        if (mode == AntiSnipeMode.Medium20s) return ANTI_SNIPE_MEDIUM_DURATION;
        if (mode == AntiSnipeMode.Slow60s) return ANTI_SNIPE_SLOW_DURATION;
        return 0;
    }

    function antiMevWindow(AntiSnipeMode mode) public pure returns (uint64) {
        uint64 snipeDur = antiSnipeDuration(mode);
        return snipeDur > 0 ? snipeDur : ANTI_MEV_DEFAULT_WINDOW;
    }

    function encodeModuleFlags(HookModules memory modules) public pure returns (uint8 flags) {
        if (modules.antiMev) flags |= MODULE_ANTI_MEV;
        if (modules.autoBurn) flags |= MODULE_AUTO_BURN;
        if (modules.deepenLp) flags |= MODULE_DEEPEN_LP;
    }

    /// @inheritdoc IOKPadV2Hook
    function quoteEffectiveFeePips(PoolId poolId, address trader, uint256 timestamp)
        public
        view
        override
        returns (uint24)
    {
        PoolConfig storage cfg = _poolConfigs[poolId];
        if (!cfg.registered) revert PoolNotRegistered();

        if (_exemptWallets[poolId][trader] || !cfg.initialized) {
            return cfg.baseFeePips;
        }

        AntiSniperConfig storage asc = _antiSniperConfigs[poolId];
        if (asc.enabled) {
            uint16 feeBps =
                computeAntiSniperFeeBps(asc.openingFeeBps, asc.decayDurationSeconds, asc.launchTimestamp, timestamp);
            return uint24(uint256(feeBps) * BPS_TO_PIPS);
        }

        if (cfg.antiSnipeMode == AntiSnipeMode.Off) {
            return cfg.baseFeePips;
        }

        uint64 duration = antiSnipeDuration(cfg.antiSnipeMode);
        if (duration == 0 || timestamp <= cfg.launchTimestamp) {
            return cfg.launchFeePips;
        }

        uint256 elapsed = timestamp - uint256(cfg.launchTimestamp);
        if (elapsed >= duration) {
            return cfg.baseFeePips;
        }

        uint256 remaining = uint256(duration) - elapsed;
        uint256 delta = uint256(cfg.launchFeePips) - uint256(cfg.baseFeePips);
        return uint24(uint256(cfg.baseFeePips) + (delta * remaining) / uint256(duration));
    }

    /// @inheritdoc IOKPadV2Hook
    function quoteEffectiveTaxBps(PoolId poolId, bool isBuy) external view override returns (uint16) {
        PoolConfig storage cfg = _poolConfigs[poolId];
        if (!cfg.registered) revert PoolNotRegistered();
        return isBuy ? cfg.buyTaxBps : cfg.sellTaxBps;
    }

    // -------------------------------------------------------------------------
    // Internal Accounting & Math
    // -------------------------------------------------------------------------

    function _accrueFeeAccounting(PoolId poolId, PoolConfig storage cfg, uint256 totalFee)
        internal
        returns (
            uint256 creatorShare,
            uint256 treasuryShare,
            uint256 partnerShare,
            uint256 buybackShare,
            uint256 burnShare,
            uint256 deepenShare
        )
    {
        if ((cfg.moduleFlags & MODULE_AUTO_BURN) != 0 && cfg.autoBurnBps > 0) {
            burnShare = (totalFee * cfg.autoBurnBps) / BPS_DENOMINATOR;
        }
        if ((cfg.moduleFlags & MODULE_DEEPEN_LP) != 0 && cfg.deepenLpBps > 0) {
            deepenShare = (totalFee * cfg.deepenLpBps) / BPS_DENOMINATOR;
        }

        uint256 distributable = totalFee - burnShare - deepenShare;

        creatorShare = (distributable * CREATOR_BPS) / BPS_DENOMINATOR;
        uint256 treasuryPool = (distributable * TREASURY_BPS) / BPS_DENOMINATOR;
        buybackShare = distributable - creatorShare - treasuryPool;

        if (cfg.partnerFeeRecipient != address(0) && cfg.partnerFeeBps > 0) {
            partnerShare = (distributable * cfg.partnerFeeBps) / BPS_DENOMINATOR;
            if (partnerShare > treasuryPool) {
                partnerShare = treasuryPool;
            }
            treasuryShare = treasuryPool - partnerShare;
        } else {
            treasuryShare = treasuryPool;
        }

        PoolFeeAccounting storage acc = _poolAccounting[poolId];
        acc.totalFeesAccrued += totalFee;
        acc.creatorFeesAccrued += creatorShare;
        acc.treasuryFeesAccrued += treasuryShare;
        acc.partnerFeesAccrued += partnerShare;
        acc.buybackFeesAccrued += buybackShare;
        acc.autoBurnAccrued += burnShare;
        acc.deepenLpAccrued += deepenShare;

        emit FeeSplitAccrued(
            poolId, totalFee, creatorShare, treasuryShare, partnerShare, buybackShare, burnShare, deepenShare
        );
    }

    /// @notice Returns false if recipient is a V1 HolderDividendPool that would revert with
    ///         UnsupportedRewardAsset() for `asset`, preventing permanent lock of V2 ERC-20 fees.
    function isDividendRecipientCompatible(address recipient, address launchToken, address asset)
        public
        view
        returns (bool)
    {
        if (recipient.code.length == 0) return true;
        try IV1DividendPoolProbe(recipient).isTrackedAsset(asset) returns (bool tracked) {
            if (tracked) return true;
            try IV1DividendPoolProbe(recipient).feeRouter() returns (address v1FeeRouter) {
                if (v1FeeRouter.code.length > 0) {
                    try IV1FeeRouterProbe(v1FeeRouter).creatorFeesQuote(recipient, asset) returns (uint256 queued) {
                        if (queued > 0) return true;
                    } catch {}
                }
            } catch {}
            try IV1DividendPoolProbe(recipient).launchFactory() returns (address v1Factory) {
                if (v1Factory.code.length > 0) {
                    try IV1LaunchFactoryProbe(v1Factory).quoteOf(launchToken) returns (address v1Quote) {
                        if (v1Quote == asset && v1Quote != address(0)) {
                            address wokbAddr = address(0);
                            try IV1LaunchFactoryProbe(v1Factory).wokb() returns (address w) {
                                wokbAddr = w;
                            } catch {}
                            if (asset != wokbAddr) return true;
                        }
                    } catch {}
                }
            } catch {}
            return false;
        } catch {
            // Not a V1 HolderDividendPool (e.g., a V2-native dividend vault)
            return true;
        }
    }

    /// @dev Attributes swaps to the PoolManager-authenticated sender, OR to the end-user trader
    ///      encoded in hookData ONLY when `sender` is an explicitly whitelisted trusted router.
    ///      Untrusted callers can never spoof hookData.
    function _resolveTrader(address sender, bytes calldata hookData) internal view returns (address trader) {
        if (trustedRouters[sender] && hookData.length == 32) {
            address attributed = abi.decode(hookData, (address));
            if (attributed != address(0)) {
                return attributed;
            }
        }
        return sender;
    }

    function _extractLaunchTokenDelta(address launchToken, PoolKey calldata key, BalanceDelta delta)
        internal
        pure
        returns (uint256)
    {
        int128 launchDelta = Currency.unwrap(key.currency0) == launchToken
            ? V4DeltaLibrary.amount0(delta)
            : V4DeltaLibrary.amount1(delta);
        return _abs128(launchDelta);
    }

    function _isBuySwap(address launchToken, PoolKey calldata key, bool zeroForOne) internal pure returns (bool) {
        if (Currency.unwrap(key.currency0) == launchToken) {
            return !zeroForOne;
        }
        return zeroForOne;
    }

    function _extractQuoteNotional(
        address quoteToken,
        PoolKey calldata key,
        BalanceDelta delta,
        int256 amountSpecified
    ) internal pure returns (uint256 notional) {
        int128 quoteDelta = Currency.unwrap(key.currency0) == quoteToken
            ? V4DeltaLibrary.amount0(delta)
            : V4DeltaLibrary.amount1(delta);
        notional = _abs128(quoteDelta);
        if (notional == 0) {
            notional = _abs256(amountSpecified);
        }
    }

    function _antiMevReferenceCap(address launchToken) internal view returns (uint256) {
        if (launchToken.code.length > 0) {
            try IERC20(launchToken).totalSupply() returns (uint256 supply) {
                if (supply > 0) return supply;
            } catch {}
        }
        return ANTI_MEV_FALLBACK_REFERENCE;
    }

    function _abs256(int256 x) internal pure returns (uint256) {
        if (x == type(int256).min) return uint256(type(int256).max) + 1;
        return uint256(x < 0 ? -x : x);
    }

    function _abs128(int128 x) internal pure returns (uint256) {
        if (x == type(int128).min) return uint256(uint128(type(int128).max)) + 1;
        return uint256(uint128(x < 0 ? -x : x));
    }
}
