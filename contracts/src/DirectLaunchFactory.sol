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

    uint256 public constant TOTAL_SUPPLY = 1_000_000_000 ether;
    uint24 public constant POOL_FEE = 10_000;
    int24 public constant TICK_SPACING = 200;
    int24 public constant MIN_USABLE_TICK = -887_200;
    int24 public constant MAX_USABLE_TICK = 887_200;
    uint8 public constant PRESET_32 = 0;
    uint8 public constant PRESET_100 = 1;
    uint8 public constant PRESET_200 = 2;
    uint16 public constant MAX_EXTRA_TAX_BPS = 500;
    uint256 public constant MAX_LAUNCH_FEE_OKB = 1 ether;
    uint16 public constant LAUNCH_OBSERVATION_CARDINALITY = 300;

    IFeeRouter public immutable feeRouter;
    LpLocker public immutable lpLocker;
    INonfungiblePositionManager public immutable positionManager;
    IUniswapV3Factory public immutable v3Factory;
    ISwapRouter02 public immutable swapRouter;
    address public immutable wokb;
    ILaunchpadTokenDeployer public immutable tokenDeployer;

    uint256 public launchFeeOKB = 0.01 ether;
    address public override dividendFactory;
    bool public override dividendFactoryLocked;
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

    address[] public allTokens;
    address[] public allowedQuotes;
    mapping(address => TokenInfo) internal _tokens;
    mapping(address => bool) public override isLaunchToken;
    mapping(address => address) public override feeRecipientOf;
    mapping(address => address) public override quoteOf;
    mapping(address => uint16) public override extraTaxBpsOf;
    mapping(address => address[]) internal _creatorTokens;
    mapping(address => address[]) internal _recipientTokens;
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

    function setDividendFactory(address dividendFactory_) external onlyOwner {
        if (dividendFactoryLocked) revert DividendFactoryAlreadySet();
        if (dividendFactory_ == address(0)) revert ZeroAddress();
        dividendFactory = dividendFactory_;
        dividendFactoryLocked = true;
        emit DividendFactorySet(dividendFactory_);
    }

    /// @notice Update the native OKB launch fee charged on future launches, capped at MAX_LAUNCH_FEE_OKB (1 OKB).
    /// @dev Callable only by owner(). Reverts OwnableUnauthorizedAccount for non-owners and LaunchFeeTooHigh()
    ///      if launchFeeOKB_ > MAX_LAUNCH_FEE_OKB.
    /// @param launchFeeOKB_ New launch fee in wei (0..MAX_LAUNCH_FEE_OKB).
    function setLaunchFeeOKB(uint256 launchFeeOKB_) external onlyOwner {
        if (launchFeeOKB_ > MAX_LAUNCH_FEE_OKB) revert LaunchFeeTooHigh();
        launchFeeOKB = launchFeeOKB_;
        emit LaunchFeeUpdated(launchFeeOKB_);
    }

    function setQuote(address quote, bool allowed, uint8 decimals, uint256 preset0, uint256 preset1, uint256 preset2)
        external
        onlyOwner
    {
        if (quote == address(0)) revert ZeroAddress();
        if (allowed && (preset0 == 0 || preset1 == 0 || preset2 == 0)) revert InvalidPreset();
        _setQuote(quote, allowed, decimals, preset0, preset1, preset2);
    }

    function allowedQuoteCount() external view returns (uint256) {
        return allowedQuotes.length;
    }

    function tokenCount() external view returns (uint256) {
        return allTokens.length;
    }

    function tokenAt(uint256 index) external view returns (address) {
        return allTokens[index];
    }

    function creatorOf(address token) external view override returns (address) {
        return _tokens[token].creator;
    }

    function getTokenInfo(address token) external view returns (TokenInfo memory) {
        return _requireToken(token);
    }

    function creatorTokens(address creator) external view returns (address[] memory) {
        return _creatorTokens[creator];
    }

    function recipientTokens(address recipient) external view returns (address[] memory) {
        return _recipientTokens[recipient];
    }

    function startingMcForPreset(uint8 preset) public view returns (uint256) {
        return startingMcForQuotePreset(wokb, preset);
    }

    function startingMcForQuotePreset(address quote, uint8 preset) public view returns (uint256) {
        QuoteConfig memory cfg = quoteConfig[quote];
        if (!cfg.allowed) revert QuoteNotAllowed();
        if (preset == PRESET_32) return cfg.preset0;
        if (preset == PRESET_100) return cfg.preset1;
        if (preset == PRESET_200) return cfg.preset2;
        revert InvalidPreset();
    }

    function predictToken(address creator, string calldata name, string calldata symbol, bytes32 salt)
        external
        view
        override
        returns (address)
    {
        bytes32 deploySalt = keccak256(abi.encode(creator, salt, creatorNonce[creator]));
        return tokenDeployer.predict(name, symbol, deploySalt);
    }

    /// @notice Launch a token into a locked 1% WOKB pool. `msg.value` pays the launch fee and any extra is an initial buy.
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

    /// @notice Launch against an allowlisted quote. Extra tax is immutable and capped at 5%.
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
