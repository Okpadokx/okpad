// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ILaunchpadToken} from "./interfaces/ILaunchpadToken.sol";
import {ILaunchpadTokenDeployer} from "./interfaces/ILaunchpadTokenDeployer.sol";
import {LpLocker} from "./LpLocker.sol";
import {LaunchMath} from "./libraries/LaunchMath.sol";
import {IFeeRouter} from "./interfaces/IFeeRouter.sol";
import {IDirectLaunchFactory} from "./interfaces/IDirectLaunchFactory.sol";
import {IHolderDividendFactory} from "./interfaces/IHolderDividendFactory.sol";
import {
    INonfungiblePositionManager,
    ISwapRouter02,
    IUniswapV3Factory,
    IUniswapV3Pool,
    IWOKB
} from "./interfaces/uniswap/IUniswapV3.sol";

/// @title DirectLaunchFactory
/// @notice Direct-to-Uniswap V3 single-sided launches against an allowlisted quote asset.
contract DirectLaunchFactory is Ownable2Step, ReentrancyGuard, IDirectLaunchFactory {
    using SafeERC20 for IERC20;

    /// @notice Fixed supply of every launch token, 1,000,000,000 tokens with 18 decimals.
    /// @dev Anyone can call. Never reverts.
    uint256 public constant TOTAL_SUPPLY = 1_000_000_000 ether;
    /// @notice Uniswap V3 fee tier of every launch pool, 10,000 (1%).
    /// @dev Anyone can call. Never reverts.
    uint24 public constant POOL_FEE = 10_000;
    /// @notice Tick spacing of the 1% pool fee tier, 200.
    /// @dev Anyone can call. Never reverts.
    int24 public constant TICK_SPACING = 200;
    /// @notice Lowest tick aligned to the tick spacing, -887,200.
    /// @dev Anyone can call. Never reverts.
    int24 public constant MIN_USABLE_TICK = -887_200;
    /// @notice Highest tick aligned to the tick spacing, 887,200.
    /// @dev Anyone can call. Never reverts.
    int24 public constant MAX_USABLE_TICK = 887_200;
    /// @notice Starting market cap preset 0.
    /// @dev Anyone can call. Never reverts.
    uint8 public constant PRESET_32 = 0;
    /// @notice Starting market cap preset 1.
    /// @dev Anyone can call. Never reverts.
    uint8 public constant PRESET_100 = 1;
    /// @notice Starting market cap preset 2.
    /// @dev Anyone can call. Never reverts.
    uint8 public constant PRESET_200 = 2;
    /// @notice Highest extra tax a launch can set, 500 bps (5%).
    /// @dev Anyone can call. Never reverts.
    uint16 public constant MAX_EXTRA_TAX_BPS = 500;
    /// @notice Highest launch fee the owner can set, 1 OKB.
    /// @dev Anyone can call. Never reverts.
    uint256 public constant MAX_LAUNCH_FEE_OKB = 1 ether;
    /// @notice Price observation slots requested on each new launch pool, 300.
    /// @dev Anyone can call. Never reverts.
    uint16 public constant LAUNCH_OBSERVATION_CARDINALITY = 300;

    /// @notice FeeRouter. The factory reads its platform treasury address, which receives every launch fee.
    /// @dev Anyone can call. Never reverts.
    IFeeRouter public immutable feeRouter;
    /// @notice LpLocker that receives and permanently locks every launch LP position.
    /// @dev Anyone can call. Never reverts.
    LpLocker public immutable lpLocker;
    /// @notice Uniswap V3 position manager used to create pools and mint LP positions.
    /// @dev Anyone can call. Never reverts.
    INonfungiblePositionManager public immutable positionManager;
    /// @notice Uniswap V3 factory used to find pools.
    /// @dev Anyone can call. Never reverts.
    IUniswapV3Factory public immutable v3Factory;
    /// @notice Uniswap V3 SwapRouter02 used for the creator's initial buy.
    /// @dev Anyone can call. Never reverts.
    ISwapRouter02 public immutable swapRouter;
    /// @notice Wrapped OKB, the default quote asset.
    /// @dev Anyone can call. Never reverts.
    address public immutable wokb;
    /// @notice LaunchpadTokenDeployer that deploys launch tokens with CREATE2.
    /// @dev Anyone can call. Never reverts.
    ILaunchpadTokenDeployer public immutable tokenDeployer;

    /// @notice Current launch fee in OKB, paid to the platform treasury on every launch.
    /// @dev Anyone can call. Never reverts.
    uint256 public launchFeeOKB = 0.01 ether;
    /// @notice HolderDividendFactory used to deploy dividend pools, or zero until set.
    /// @dev Anyone can call. Never reverts.
    address public override dividendFactory;
    /// @notice Whether the dividend factory has been set. Once true, it can never change.
    /// @dev Anyone can call. Never reverts.
    bool public override dividendFactoryLocked;
    /// @notice Number of launches a creator has made. Used in the token address salt.
    /// @dev Anyone can call. Never reverts.
    mapping(address => uint256) public override creatorNonce;

    struct TokenInfo {
        address token;
        address creator;
        address feeRecipient;
        string name;
        string symbol;
        string metadataURI;
        uint256 createdAt;
        address pool;
        uint256 positionId;
        uint256 startingMcOkb;
        bool tokenIsToken0;
        address quote;
        uint256 startingMc;
        uint16 extraTaxBps;
        uint8 quoteDecimals;
    }

    struct LaunchParams {
        string name;
        string symbol;
        string metadataURI;
        address feeRecipient;
        uint8 preset;
        bytes32 salt;
        uint256 minTokensOut;
        address quote;
        uint16 extraTaxBps;
        uint256 quoteBuyAmount;
    }

    struct QuoteConfig {
        bool allowed;
        uint8 decimals;
        uint256 preset0;
        uint256 preset1;
        uint256 preset2;
    }

    /// @notice Launch tokens in launch order. Read one with `tokenAt`.
    /// @dev Anyone can call. Never reverts.
    address[] public allTokens;
    /// @notice Quote assets that have ever been allowed. A quote can later be disallowed, so check `quoteConfig`.
    /// @dev Anyone can call. Never reverts.
    address[] public allowedQuotes;
    mapping(address => TokenInfo) internal _tokens;
    /// @notice Whether an address is a token launched by this factory.
    /// @dev Anyone can call. Never reverts.
    mapping(address => bool) public override isLaunchToken;
    /// @notice Address that receives a launch token's creator fee share.
    /// @dev Anyone can call. Never reverts.
    mapping(address => address) public override feeRecipientOf;
    /// @notice Quote asset of a launch token.
    /// @dev Anyone can call. Never reverts.
    mapping(address => address) public override quoteOf;
    /// @notice Extra tax of a launch token in basis points, charged only on trades through TaxRouter.
    /// @dev Anyone can call. Never reverts.
    mapping(address => uint16) public override extraTaxBpsOf;
    mapping(address => address[]) internal _creatorTokens;
    mapping(address => address[]) internal _recipientTokens;
    /// @notice Configuration of a quote asset: whether it is allowed, its decimals, and its three starting market cap presets.
    /// @dev Anyone can call. Never reverts.
    mapping(address => QuoteConfig) public quoteConfig;
    mapping(address => bool) internal _everListedQuote;

    error ZeroAddress();
    error EmptyName();
    error UnknownToken();
    error InvalidPreset();
    error LaunchFeeTooLow();
    error LaunchFeeTooHigh();
    error TransferFailed();
    error Slippage();
    error PoolMismatch();
    error PoolPriceMismatch();
    error NameTooLong();
    error SymbolTooLong();
    error MetadataTooLong();
    error SaltUsed();
    error QuoteNotAllowed();
    error TaxTooHigh();
    error UnexpectedValue();
    error DividendFactoryAlreadySet();

    event LaunchFeeUpdated(uint256 launchFeeOKB);
    event DividendFactorySet(address indexed dividendFactory);
    event QuoteConfigured(address indexed quote, bool allowed, uint8 decimals, uint256 preset0, uint256 preset1, uint256 preset2);
    event TokenLaunched(
        address indexed token,
        address indexed creator,
        address indexed feeRecipient,
        address pool,
        uint256 positionId,
        uint256 startingMcOkb,
        string name,
        string symbol,
        string metadataURI
    );
    event QuotedLaunch(address indexed token, address indexed quote, uint256 startingMc, uint16 extraTaxBps);
    event InitialBuy(address indexed token, address indexed buyer, uint256 okbIn, uint256 tokensOut);
    event InitialQuoteBuy(address indexed token, address indexed buyer, uint256 quoteIn, uint256 tokensOut);

    /// @notice Sets the owner and protocol contracts and enables WOKB as a quote asset with 18 decimals and starting
    ///         market caps of 32, 100 and 200 OKB.
    /// @dev Only the deployer can execute this, once during deployment.
    /// @dev Reverts with OwnableInvalidOwner if owner_ is zero, or ZeroAddress if any other address argument is zero.
    constructor(
        address owner_,
        address feeRouter_,
        address lpLocker_,
        address positionManager_,
        address v3Factory_,
        address swapRouter_,
        address wokb_,
        address tokenDeployer_
    ) Ownable(owner_) {
        if (
            feeRouter_ == address(0) || lpLocker_ == address(0) || positionManager_ == address(0) || v3Factory_ == address(0)
                || swapRouter_ == address(0) || wokb_ == address(0) || tokenDeployer_ == address(0)
        ) revert ZeroAddress();
        feeRouter = IFeeRouter(feeRouter_);
        lpLocker = LpLocker(payable(lpLocker_));
        positionManager = INonfungiblePositionManager(positionManager_);
        v3Factory = IUniswapV3Factory(v3Factory_);
        swapRouter = ISwapRouter02(swapRouter_);
        wokb = wokb_;
        tokenDeployer = ILaunchpadTokenDeployer(tokenDeployer_);
        _setQuote(wokb_, true, 18, 32 ether, 100 ether, 200 ether);
    }

    /// @notice Sets the HolderDividendFactory once and locks it. Launches that name it as fee recipient get a dividend pool.
    /// @dev Only the owner can call. Can be called only once.
    /// @param dividendFactory_ HolderDividendFactory address.
    /// @dev Reverts with `OwnableUnauthorizedAccount` if the caller is not the owner, `DividendFactoryAlreadySet`
    ///      if it is already locked, and `ZeroAddress` if `dividendFactory_` is zero.
    function setDividendFactory(address dividendFactory_) external onlyOwner {
        if (dividendFactoryLocked) revert DividendFactoryAlreadySet();
        if (dividendFactory_ == address(0)) revert ZeroAddress();
        dividendFactory = dividendFactory_;
        dividendFactoryLocked = true;
        emit DividendFactorySet(dividendFactory_);
    }

    /// @notice Sets the OKB launch fee charged on future launches. It can be set to 0 and at most `MAX_LAUNCH_FEE_OKB` (1 OKB).
    /// @dev Only the owner can call.
    /// @param launchFeeOKB_ New launch fee in wei, from 0 to `MAX_LAUNCH_FEE_OKB`.
    /// @dev Reverts with `OwnableUnauthorizedAccount` if the caller is not the owner, and `LaunchFeeTooHigh` if
    ///      `launchFeeOKB_` is above `MAX_LAUNCH_FEE_OKB`.
    function setLaunchFeeOKB(uint256 launchFeeOKB_) external onlyOwner {
        if (launchFeeOKB_ > MAX_LAUNCH_FEE_OKB) revert LaunchFeeTooHigh();
        launchFeeOKB = launchFeeOKB_;
        emit LaunchFeeUpdated(launchFeeOKB_);
    }

    /// @notice Allows or disallows a quote asset and sets its decimals and three starting market cap presets.
    /// @dev Only the owner can call. Changing a quote does not affect tokens already launched against it.
    /// @param quote Quote asset address.
    /// @param allowed True to allow launches against this quote, false to disallow.
    /// @param decimals Decimals of the quote asset.
    /// @param preset0 Starting market cap for preset 0, in quote units.
    /// @param preset1 Starting market cap for preset 1, in quote units.
    /// @param preset2 Starting market cap for preset 2, in quote units.
    /// @dev Reverts with `OwnableUnauthorizedAccount` if the caller is not the owner, `ZeroAddress` if `quote` is
    ///      zero, and `InvalidPreset` if `allowed` is true and any preset is zero.
    function setQuote(address quote, bool allowed, uint8 decimals, uint256 preset0, uint256 preset1, uint256 preset2)
        external
        onlyOwner
    {
        if (quote == address(0)) revert ZeroAddress();
        if (allowed && (preset0 == 0 || preset1 == 0 || preset2 == 0)) revert InvalidPreset();
        _setQuote(quote, allowed, decimals, preset0, preset1, preset2);
    }

    /// @notice Number of quote assets that have ever been allowed, including ones later disallowed.
    /// @dev Anyone can call. Never reverts.
    /// @return Number of entries in `allowedQuotes`.
    function allowedQuoteCount() external view returns (uint256) {
        return allowedQuotes.length;
    }

    /// @notice Number of tokens launched by this factory.
    /// @dev Anyone can call. Never reverts.
    /// @return Number of launched tokens.
    function tokenCount() external view returns (uint256) {
        return allTokens.length;
    }

    /// @notice Launch token at `index` in launch order.
    /// @dev Anyone can call.
    /// @param index Zero-based index, lower than `tokenCount()`.
    /// @return Launch token address.
    /// @dev Reverts with a panic if `index` is not lower than `tokenCount()`.
    function tokenAt(uint256 index) external view returns (address) {
        return allTokens[index];
    }

    /// @notice Creator of a launch token, or zero if the token was not launched here.
    /// @dev Anyone can call. Never reverts.
    /// @param token Token to look up.
    /// @return Creator address, or zero.
    function creatorOf(address token) external view override returns (address) {
        return _tokens[token].creator;
    }

    /// @notice Full launch record of a token: creator, fee recipient, metadata, pool, position, quote, and tax.
    /// @dev Anyone can call.
    /// @param token Launch token to look up.
    /// @return The token's launch record.
    /// @dev Reverts with `UnknownToken` if `token` was not launched by this factory.
    function getTokenInfo(address token) external view returns (TokenInfo memory) {
        return _requireToken(token);
    }

    /// @notice All tokens launched by a creator.
    /// @dev Anyone can call. Never reverts.
    /// @param creator Creator address.
    /// @return Token addresses in launch order.
    function creatorTokens(address creator) external view returns (address[] memory) {
        return _creatorTokens[creator];
    }

    /// @notice All launch tokens whose creator fee share goes to a fee recipient.
    /// @dev Anyone can call. Never reverts.
    /// @param recipient Fee recipient address.
    /// @return Token addresses in launch order.
    function recipientTokens(address recipient) external view returns (address[] memory) {
        return _recipientTokens[recipient];
    }

    /// @notice Starting market cap in OKB for a preset of WOKB-quoted launches.
    /// @dev Anyone can call.
    /// @param preset Preset index: 0, 1, or 2.
    /// @return Starting market cap in OKB.
    /// @dev Reverts with `QuoteNotAllowed` if WOKB is not an allowed quote, and `InvalidPreset` if `preset` is above 2.
    function startingMcForPreset(uint8 preset) public view returns (uint256) {
        return startingMcForQuotePreset(wokb, preset);
    }

    /// @notice Starting market cap, in units of `quote`, for a preset of launches against that quote.
    /// @dev Anyone can call.
    /// @param quote Quote asset.
    /// @param preset Preset index: 0, 1, or 2.
    /// @return Starting market cap in quote units.
    /// @dev Reverts with `QuoteNotAllowed` if `quote` is not allowed, and `InvalidPreset` if `preset` is above 2.
    function startingMcForQuotePreset(address quote, uint8 preset) public view returns (uint256) {
        QuoteConfig memory cfg = quoteConfig[quote];
        if (!cfg.allowed) revert QuoteNotAllowed();
        if (preset == PRESET_32) return cfg.preset0;
        if (preset == PRESET_100) return cfg.preset1;
        if (preset == PRESET_200) return cfg.preset2;
        revert InvalidPreset();
    }

    /// @notice Predicts the address of the creator's next token with this name, symbol, and salt.
    /// @dev Anyone can call. The result uses the creator's current nonce, so it changes after the creator launches.
    /// @param creator Address that will launch the token.
    /// @param name Token name.
    /// @param symbol Token symbol.
    /// @param salt Creator-chosen salt.
    /// @return Predicted token address.
    /// @dev Reverts with `ZeroAddress` if the token deployer has no factory set.
    function predictToken(address creator, string calldata name, string calldata symbol, bytes32 salt)
        external
        view
        override
        returns (address)
    {
        bytes32 deploySalt = keccak256(abi.encode(creator, salt, creatorNonce[creator]));
        return tokenDeployer.predict(name, symbol, deploySalt);
    }

    /// @notice Launches a token into a 1% WOKB pool whose LP position is locked forever in LpLocker. `msg.value` pays
    ///         the launch fee, and any extra OKB is an initial buy for the creator.
    /// @dev Anyone can call with OKB. If `feeRecipient` is the dividend factory or the token's predicted dividend
    ///      pool, the token gets a dividend pool and that pool becomes the fee recipient.
    /// @param name Token name, 1 to 32 bytes.
    /// @param symbol Token symbol, 1 to 12 bytes.
    /// @param metadataURI Metadata URI, at most 2,048 bytes.
    /// @param feeRecipient Address that receives the creator fee share. Zero means the creator.
    /// @param preset Starting market cap preset: 0, 1, or 2.
    /// @param salt Creator-chosen salt for the token address.
    /// @param minTokensOut Minimum tokens from the initial buy. Must be 0 if there is no initial buy.
    /// @return token Address of the new token.
    /// @return positionId Locked LP NFT id.
    /// @return tokensOut Tokens bought by the initial buy, or 0.
    /// @dev Reverts with `EmptyName`, `NameTooLong`, `SymbolTooLong`, or `MetadataTooLong` for bad strings,
    ///      `QuoteNotAllowed` if WOKB is not allowed, `InvalidPreset` for a bad preset, `LaunchFeeTooLow` if
    ///      `msg.value` is below the launch fee, `SaltUsed` if the token address already exists, `PoolMismatch` or
    ///      `PoolPriceMismatch` if the pool is not at the expected price, `TransferFailed` if the treasury rejects
    ///      the launch fee, and `Slippage` if the initial buy returns too few tokens or there is no buy but
    ///      `minTokensOut` is above 0.
    function launch(
        string calldata name,
        string calldata symbol,
        string calldata metadataURI,
        address feeRecipient,
        uint8 preset,
        bytes32 salt,
        uint256 minTokensOut
    ) external payable nonReentrant returns (address token, uint256 positionId, uint256 tokensOut) {
        return _launch(
            LaunchParams({
                name: name,
                symbol: symbol,
                metadataURI: metadataURI,
                feeRecipient: feeRecipient,
                preset: preset,
                salt: salt,
                minTokensOut: minTokensOut,
                quote: wokb,
                extraTaxBps: 0,
                quoteBuyAmount: 0
            })
        );
    }

    /// @notice Launches a token against an allowed quote asset into a 1% pool whose LP position is locked forever.
    ///         The launch fee is paid in OKB. An optional initial buy is paid in the quote asset, or in OKB for WOKB quotes.
    /// @dev Anyone can call. The extra tax is fixed at launch and is charged only on trades through TaxRouter.
    ///      If `feeRecipient` is the dividend factory or the token's predicted dividend pool, the token gets a
    ///      dividend pool and that pool becomes the fee recipient.
    /// @param name Token name, 1 to 32 bytes.
    /// @param symbol Token symbol, 1 to 12 bytes.
    /// @param metadataURI Metadata URI, at most 2,048 bytes.
    /// @param feeRecipient Address that receives the creator fee share. Zero means the creator.
    /// @param preset Starting market cap preset: 0, 1, or 2.
    /// @param salt Creator-chosen salt for the token address.
    /// @param minTokensOut Minimum tokens from the initial buy. Must be 0 if there is no initial buy.
    /// @param quote Allowed quote asset.
    /// @param extraTaxBps Extra tax in basis points, at most `MAX_EXTRA_TAX_BPS` (5%).
    /// @param quoteBuyAmount Initial buy amount in the quote token, for non-WOKB quotes. The caller must approve it.
    /// @return token Address of the new token.
    /// @return positionId Locked LP NFT id.
    /// @return tokensOut Tokens bought by the initial buy, or 0.
    /// @dev Reverts with `EmptyName`, `NameTooLong`, `SymbolTooLong`, or `MetadataTooLong` for bad strings,
    ///      `TaxTooHigh` if `extraTaxBps` is above 5%, `QuoteNotAllowed` if `quote` is not allowed, `InvalidPreset`
    ///      for a bad preset, `LaunchFeeTooLow` if `msg.value` is below the launch fee, `UnexpectedValue` if a
    ///      non-WOKB quote launch sends more OKB than the launch fee, `SaltUsed` if the token address already
    ///      exists, `PoolMismatch` or `PoolPriceMismatch` if the pool is not at the expected price, `TransferFailed`
    ///      if the treasury rejects the launch fee, and `Slippage` if the initial buy returns too few tokens or
    ///      there is no buy but `minTokensOut` is above 0.
    function launchQuoted(
        string calldata name,
        string calldata symbol,
        string calldata metadataURI,
        address feeRecipient,
        uint8 preset,
        bytes32 salt,
        uint256 minTokensOut,
        address quote,
        uint16 extraTaxBps,
        uint256 quoteBuyAmount
    ) external payable nonReentrant returns (address token, uint256 positionId, uint256 tokensOut) {
        return _launch(
            LaunchParams({
                name: name,
                symbol: symbol,
                metadataURI: metadataURI,
                feeRecipient: feeRecipient,
                preset: preset,
                salt: salt,
                minTokensOut: minTokensOut,
                quote: quote,
                extraTaxBps: extraTaxBps,
                quoteBuyAmount: quoteBuyAmount
            })
        );
    }

    function _launch(LaunchParams memory p) internal returns (address token, uint256 positionId, uint256 tokensOut) {
        if (bytes(p.name).length == 0 || bytes(p.symbol).length == 0) revert EmptyName();
        if (bytes(p.name).length > 32) revert NameTooLong();
        if (bytes(p.symbol).length > 12) revert SymbolTooLong();
        if (bytes(p.metadataURI).length > 2048) revert MetadataTooLong();
        if (p.extraTaxBps > MAX_EXTRA_TAX_BPS) revert TaxTooHigh();
        QuoteConfig memory cfg = quoteConfig[p.quote];
        if (!cfg.allowed) revert QuoteNotAllowed();
        if (msg.value < launchFeeOKB) revert LaunchFeeTooLow();
        if (p.quote != wokb && msg.value != launchFeeOKB) revert UnexpectedValue();

        uint256 startingMc = startingMcForQuotePreset(p.quote, p.preset);
        uint256 startingMcOkb = p.quote == wokb ? startingMc : 0;

        uint256 nonce = creatorNonce[msg.sender];
        bytes32 deploySalt = keccak256(abi.encode(msg.sender, p.salt, nonce));
        creatorNonce[msg.sender] = nonce + 1;
        address predicted = tokenDeployer.predict(p.name, p.symbol, deploySalt);
        if (predicted.code.length != 0 || isLaunchToken[predicted]) revert SaltUsed();
        bool useDividendPool = dividendFactoryLocked
            && (p.feeRecipient == dividendFactory || p.feeRecipient == IHolderDividendFactory(dividendFactory).predictPool(predicted));
        token = tokenDeployer.deploy(p.name, p.symbol, deploySalt);
        isLaunchToken[token] = true;
        quoteOf[token] = p.quote;
        extraTaxBpsOf[token] = p.extraTaxBps;
        address recipient = useDividendPool
            ? IHolderDividendFactory(dividendFactory).predictPool(token)
            : (p.feeRecipient == address(0) ? msg.sender : p.feeRecipient);
        feeRecipientOf[token] = recipient;

        bool tokenIsToken0 = token < p.quote;
        (address token0, address token1) = tokenIsToken0 ? (token, p.quote) : (p.quote, token);
        (int24 tickLower, int24 tickUpper, uint160 sqrtPriceX96) = p.quote == wokb
            ? _range(p.preset, tokenIsToken0)
            : LaunchMath.singleSidedRange(startingMc, TOTAL_SUPPLY, tokenIsToken0);
        if (tickLower % TICK_SPACING != 0 || tickUpper % TICK_SPACING != 0) revert PoolMismatch();

        address pool = positionManager.createAndInitializePoolIfNecessary(token0, token1, POOL_FEE, sqrtPriceX96);
        if (v3Factory.getPool(token0, token1, POOL_FEE) != pool) revert PoolMismatch();
        (uint160 livePrice,,,,,,) = IUniswapV3Pool(pool).slot0();
        if (livePrice != sqrtPriceX96) revert PoolPriceMismatch();
        IUniswapV3Pool(pool).increaseObservationCardinalityNext(LAUNCH_OBSERVATION_CARDINALITY);

        IERC20(token).forceApprove(address(positionManager), TOTAL_SUPPLY);
        (positionId,,,) = positionManager.mint(
            INonfungiblePositionManager.MintParams({
                token0: token0,
                token1: token1,
                fee: POOL_FEE,
                tickLower: tickLower,
                tickUpper: tickUpper,
                amount0Desired: tokenIsToken0 ? TOTAL_SUPPLY : 0,
                amount1Desired: tokenIsToken0 ? 0 : TOTAL_SUPPLY,
                amount0Min: 0,
                amount1Min: 0,
                recipient: address(lpLocker),
                deadline: block.timestamp
            })
        );

        lpLocker.lockPosition(token, positionId);

        uint256 leftover = IERC20(token).balanceOf(address(this));
        if (leftover > 0) {
            ILaunchpadToken(token).burn(leftover);
        }

        _tokens[token] = TokenInfo({
            token: token,
            creator: msg.sender,
            feeRecipient: recipient,
            name: p.name,
            symbol: p.symbol,
            metadataURI: p.metadataURI,
            createdAt: block.timestamp,
            pool: pool,
            positionId: positionId,
            startingMcOkb: startingMcOkb,
            tokenIsToken0: tokenIsToken0,
            quote: p.quote,
            startingMc: startingMc,
            extraTaxBps: p.extraTaxBps,
            quoteDecimals: cfg.decimals
        });
        allTokens.push(token);
        _creatorTokens[msg.sender].push(token);
        _recipientTokens[recipient].push(token);

        if (useDividendPool) {
            address deployedPool = IHolderDividendFactory(dividendFactory).deployPoolForLaunch(token, pool, p.quote);
            if (deployedPool != recipient) revert PoolMismatch();
            ILaunchpadToken(token).setDividendPool(deployedPool);
        }

        address treasury = feeRouter.platformTreasury();
        (bool feeSent,) = treasury.call{value: launchFeeOKB}("");
        if (!feeSent) revert TransferFailed();

        if (p.quote == wokb) {
            uint256 buyOkb = msg.value - launchFeeOKB;
            if (buyOkb > 0) {
                IWOKB(wokb).deposit{value: buyOkb}();
                tokensOut = _swapQuoteForToken(token, wokb, msg.sender, buyOkb, p.minTokensOut);
                emit InitialBuy(token, msg.sender, buyOkb, tokensOut);
            } else if (p.minTokensOut > 0) {
                revert Slippage();
            }
        } else if (p.quoteBuyAmount > 0) {
            IERC20(p.quote).safeTransferFrom(msg.sender, address(this), p.quoteBuyAmount);
            tokensOut = _swapQuoteForToken(token, p.quote, msg.sender, p.quoteBuyAmount, p.minTokensOut);
            emit InitialQuoteBuy(token, msg.sender, p.quoteBuyAmount, tokensOut);
        } else if (p.minTokensOut > 0) {
            revert Slippage();
        }

        emit TokenLaunched(
            token, msg.sender, recipient, pool, positionId, startingMcOkb, p.name, p.symbol, p.metadataURI
        );
        emit QuotedLaunch(token, p.quote, startingMc, p.extraTaxBps);
    }

    function _swapQuoteForToken(address token, address quote, address buyer, uint256 quoteIn, uint256 minTokensOut)
        internal
        returns (uint256 tokensOut)
    {
        IERC20(quote).forceApprove(address(swapRouter), quoteIn);
        tokensOut = swapRouter.exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: quote,
                tokenOut: token,
                fee: POOL_FEE,
                recipient: buyer,
                amountIn: quoteIn,
                amountOutMinimum: minTokensOut,
                sqrtPriceLimitX96: 0
            })
        );
        if (tokensOut < minTokensOut) revert Slippage();
    }

    function _range(uint8 preset, bool tokenIsToken0)
        internal
        pure
        returns (int24 tickLower, int24 tickUpper, uint160 sqrtPriceX96)
    {
        if (tokenIsToken0) {
            tickUpper = MAX_USABLE_TICK;
            if (preset == PRESET_32) {
                tickLower = -172_600;
                sqrtPriceX96 = 14_160_672_437_088_442_034_756_227;
            } else if (preset == PRESET_100) {
                tickLower = -161_200;
                sqrtPriceX96 = 25_039_136_918_650_194_307_097_883;
            } else if (preset == PRESET_200) {
                tickLower = -154_200;
                sqrtPriceX96 = 35_531_604_878_964_821_176_485_486;
            } else {
                revert InvalidPreset();
            }
        } else {
            tickLower = MIN_USABLE_TICK;
            if (preset == PRESET_32) {
                tickUpper = 172_600;
                sqrtPriceX96 = 443_254_932_399_781_146_543_600_852_788_155;
            } else if (preset == PRESET_100) {
                tickUpper = 161_200;
                sqrtPriceX96 = 250_679_083_876_963_342_606_219_872_040_704;
            } else if (preset == PRESET_200) {
                tickUpper = 154_200;
                sqrtPriceX96 = 176_653_655_955_546_853_378_467_418_172_841;
            } else {
                revert InvalidPreset();
            }
        }
    }

    function _setQuote(address quote, bool allowed, uint8 decimals, uint256 preset0, uint256 preset1, uint256 preset2)
        internal
    {
        quoteConfig[quote] = QuoteConfig({
            allowed: allowed,
            decimals: decimals,
            preset0: preset0,
            preset1: preset1,
            preset2: preset2
        });
        if (allowed && !_everListedQuote[quote]) {
            _everListedQuote[quote] = true;
            allowedQuotes.push(quote);
        }
        emit QuoteConfigured(quote, allowed, decimals, preset0, preset1, preset2);
    }

    function _requireToken(address token) internal view returns (TokenInfo memory info) {
        info = _tokens[token];
        if (info.token == address(0)) revert UnknownToken();
    }
}
