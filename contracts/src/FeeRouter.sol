// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {LaunchpadToken} from "./LaunchpadToken.sol";
import {IDirectLaunchFactory} from "./interfaces/IDirectLaunchFactory.sol";
import {ISwapRouter02, IUniswapV3Factory, IWOKB} from "./interfaces/uniswap/IUniswapV3.sol";

/// @title FeeRouter
/// @notice Splits collected launch fees 70% creator / 10% platform treasury / 20% buyback and burn.
contract FeeRouter is Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant CREATOR_BPS = 7000;
    uint256 public constant TREASURY_BPS = 1000;
    uint256 public constant BUYBACK_BPS = 2000;
    uint256 public constant BPS_DENOMINATOR = 10_000;
    uint24 public constant POOL_FEE = 10_000;

    address public constant USDC = 0xB6CEceAB302E2E4948951eE7843FC24E92933061;
    address public constant USDG = 0x4ae46a509F6b1D9056937BA4500cb143933D2dc8;
    address public constant USDT0 = 0x779Ded0c9e1022225f8E0630b35a9b54bE713736;

    address public immutable platformTreasury;
    address public immutable wokb;
    ISwapRouter02 public immutable swapRouter;
    IUniswapV3Factory public immutable v3Factory;

    IDirectLaunchFactory public factory;
    address public locker;
    address public taxRouter;
    bool public wiringLocked;
    bool public taxRouterLocked;

    address public mainToken;
    bool public mainTokenLocked;

    mapping(address => uint256) public creatorFees;
    uint256 public treasuryFees;
    mapping(address => mapping(address => uint256)) public creatorFeesQuote;
    mapping(address => uint256) public treasuryFeesQuote;
    mapping(address => uint256) public pendingBuybackQuote;

    uint256 public totalFeesCollected;
    uint256 public totalCreatorFeesAccrued;
    uint256 public totalTreasuryFeesAccrued;
    uint256 public pendingBuybackOKB;
    uint256 public totalOkbSpentOnBuybacks;
    uint256 public totalMainTokenBurned;

    error ZeroAddress();
    error OnlyFeeSource();
    error OnlyTreasury();
    error WiringAlreadyLocked();
    error WiringIncomplete();
    error TaxRouterAlreadyLocked();
    error MainTokenAlreadyLocked();
    error MainTokenNotLocked();
    error InvalidMainToken();
    error UnknownToken();
    error RecipientMismatch();
    error NothingToClaim();
    error ClaimFailed();
    error NothingToBuyback();
    error Slippage();
    error ZeroFee();
    error QuoteMismatch();
    error NoRoute();
    error OnlyWokb();
    error ZeroMinOut();

    event WiringLocked(address indexed factory, address indexed locker);
    event TaxRouterLocked(address indexed taxRouter);
    event FeeRouted(
        address indexed token,
        address indexed feeRecipient,
        uint256 totalFee,
        uint256 creatorShare,
        uint256 treasuryShare,
        uint256 buybackShare
    );
    event QuoteFeeRouted(
        address indexed token,
        address indexed quote,
        address indexed feeRecipient,
        uint256 totalFee,
        uint256 creatorShare,
        uint256 treasuryShare,
        uint256 buybackShare
    );
    event CreatorFeesClaimed(address indexed recipient, uint256 amount);
    event CreatorQuoteFeesClaimed(address indexed recipient, address indexed quote, uint256 amount);
    event TreasuryFeesClaimed(address indexed treasury, uint256 amount);
    event TreasuryQuoteFeesClaimed(address indexed treasury, address indexed quote, uint256 amount);
    event MainTokenLocked(address indexed token);
    event BuybackAccumulated(uint256 amount, uint256 pendingBuybackOKB);
    event BuybackAndBurn(uint256 okbSpent, uint256 tokensBurned);

    constructor(address owner_, address platformTreasury_, address wokb_, address swapRouter_, address v3Factory_)
        Ownable(owner_)
    {
        if (platformTreasury_ == address(0) || wokb_ == address(0) || swapRouter_ == address(0) || v3Factory_ == address(0))
        {
            revert ZeroAddress();
        }
        platformTreasury = platformTreasury_;
        wokb = wokb_;
        swapRouter = ISwapRouter02(swapRouter_);
        v3Factory = IUniswapV3Factory(v3Factory_);
    }

    function setWiring(address factory_, address locker_) external onlyOwner {
        if (wiringLocked) revert WiringAlreadyLocked();
        if (factory_ == address(0) || locker_ == address(0)) revert ZeroAddress();
        factory = IDirectLaunchFactory(factory_);
        locker = locker_;
        wiringLocked = true;
        emit WiringLocked(factory_, locker_);
    }

    function setTaxRouter(address taxRouter_) external onlyOwner {
        if (taxRouterLocked) revert TaxRouterAlreadyLocked();
        if (taxRouter_ == address(0)) revert ZeroAddress();
        taxRouter = taxRouter_;
        taxRouterLocked = true;
        emit TaxRouterLocked(taxRouter_);
    }

    /// @notice Accrue a collected native OKB fee. 10% treasury, 20% buyback, remainder to `feeRecipient`.
    function routeFee(address token, address feeRecipient) external payable {
        if (msg.sender != locker && (taxRouter == address(0) || msg.sender != taxRouter)) revert OnlyFeeSource();
        if (msg.value == 0) revert ZeroFee();
        if (!wiringLocked || !factory.isLaunchToken(token)) revert UnknownToken();
        if (feeRecipient == address(0) || factory.feeRecipientOf(token) != feeRecipient) revert RecipientMismatch();

        uint256 treasuryShare = (msg.value * TREASURY_BPS) / BPS_DENOMINATOR;
        uint256 buybackShare = (msg.value * BUYBACK_BPS) / BPS_DENOMINATOR;
        uint256 creatorShare = msg.value - treasuryShare - buybackShare;

        creatorFees[feeRecipient] += creatorShare;
        treasuryFees += treasuryShare;
        pendingBuybackOKB += buybackShare;
        totalFeesCollected += msg.value;
        totalCreatorFeesAccrued += creatorShare;
        totalTreasuryFeesAccrued += treasuryShare;

        emit FeeRouted(token, feeRecipient, msg.value, creatorShare, treasuryShare, buybackShare);
        if (buybackShare > 0) {
            emit BuybackAccumulated(buybackShare, pendingBuybackOKB);
        }
    }

    /// @notice Accrue a collected ERC-20 quote fee with the same 70/10/20 split. Zero units are left unassigned.
    function routeFeeToken(address token, address feeRecipient, address quote, uint256 amount) external {
        if (msg.sender != locker && (taxRouter == address(0) || msg.sender != taxRouter)) revert OnlyFeeSource();
        if (amount == 0) revert ZeroFee();
        if (quote == address(0) || quote == wokb) revert QuoteMismatch();
        if (!wiringLocked || !factory.isLaunchToken(token)) revert UnknownToken();
        if (feeRecipient == address(0) || factory.feeRecipientOf(token) != feeRecipient) revert RecipientMismatch();
        if (factory.quoteOf(token) != quote) revert QuoteMismatch();

        IERC20(quote).safeTransferFrom(msg.sender, address(this), amount);

        uint256 treasuryShare = (amount * TREASURY_BPS) / BPS_DENOMINATOR;
        uint256 buybackShare = (amount * BUYBACK_BPS) / BPS_DENOMINATOR;
        uint256 creatorShare = amount - treasuryShare - buybackShare;

        creatorFeesQuote[feeRecipient][quote] += creatorShare;
        treasuryFeesQuote[quote] += treasuryShare;
        pendingBuybackQuote[quote] += buybackShare;

        emit QuoteFeeRouted(token, quote, feeRecipient, amount, creatorShare, treasuryShare, buybackShare);
    }

    function claimCreatorFees() external nonReentrant {
        uint256 amount = creatorFees[msg.sender];
        if (amount == 0) revert NothingToClaim();
        creatorFees[msg.sender] = 0;
        emit CreatorFeesClaimed(msg.sender, amount);
        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert ClaimFailed();
    }

    function claimCreatorFeesQuote(address quote) external nonReentrant {
        uint256 amount = creatorFeesQuote[msg.sender][quote];
        if (amount == 0) revert NothingToClaim();
        creatorFeesQuote[msg.sender][quote] = 0;
        emit CreatorQuoteFeesClaimed(msg.sender, quote, amount);
        IERC20(quote).safeTransfer(msg.sender, amount);
    }

    function claimTreasuryFees() external nonReentrant {
        if (msg.sender != platformTreasury) revert OnlyTreasury();
        uint256 amount = treasuryFees;
        if (amount == 0) revert NothingToClaim();
        treasuryFees = 0;
        emit TreasuryFeesClaimed(platformTreasury, amount);
        (bool ok,) = platformTreasury.call{value: amount}("");
        if (!ok) revert ClaimFailed();
    }

    function claimTreasuryFeesQuote(address quote) external nonReentrant {
        if (msg.sender != platformTreasury) revert OnlyTreasury();
        uint256 amount = treasuryFeesQuote[quote];
        if (amount == 0) revert NothingToClaim();
        treasuryFeesQuote[quote] = 0;
        emit TreasuryQuoteFeesClaimed(platformTreasury, quote, amount);
        IERC20(quote).safeTransfer(platformTreasury, amount);
    }

    function setAndLockMainToken(address _mainToken) external onlyOwner {
        if (mainTokenLocked) revert MainTokenAlreadyLocked();
        if (!wiringLocked) revert WiringIncomplete();
        if (_mainToken == address(0)) revert ZeroAddress();
        if (!factory.isLaunchToken(_mainToken)) revert InvalidMainToken();
        if (factory.quoteOf(_mainToken) != wokb) revert QuoteMismatch();
        mainToken = _mainToken;
        mainTokenLocked = true;
        emit MainTokenLocked(_mainToken);
    }

    /// @notice Permissionless buyback of the locked main token through Uniswap V3, then burn.
    function executeBuybackAndBurn(uint256 minTokensOut) external nonReentrant returns (uint256 tokensBurned) {
        if (!mainTokenLocked) revert MainTokenNotLocked();
        if (minTokensOut == 0) revert ZeroMinOut();
        uint256 amount = pendingBuybackOKB;
        if (amount == 0) revert NothingToBuyback();
        pendingBuybackOKB = 0;
        tokensBurned = _buyMainAndBurn(amount, minTokensOut);
    }

    /// @notice Convert a pending ERC-20 buyback balance to OKB, then buy and burn the main token.
    function executeBuybackAndBurnQuote(address quote, uint256 minTokensOut)
        external
        nonReentrant
        returns (uint256 tokensBurned)
    {
        if (!mainTokenLocked) revert MainTokenNotLocked();
        if (minTokensOut == 0) revert ZeroMinOut();
        if (quote == address(0) || quote == wokb) revert QuoteMismatch();
        uint256 amount = pendingBuybackQuote[quote];
        if (amount == 0) revert NothingToBuyback();
        pendingBuybackQuote[quote] = 0;

        uint256 wokbOut = _swapQuoteToWokb(quote, amount);
        IWOKB(wokb).withdraw(wokbOut);
        tokensBurned = _buyMainAndBurn(wokbOut, minTokensOut);
    }

    function previewSplit(uint256 feeAmount)
        external
        pure
        returns (uint256 creatorShare, uint256 treasuryShare, uint256 buybackShare)
    {
        treasuryShare = (feeAmount * TREASURY_BPS) / BPS_DENOMINATOR;
        buybackShare = (feeAmount * BUYBACK_BPS) / BPS_DENOMINATOR;
        creatorShare = feeAmount - treasuryShare - buybackShare;
    }

    function _buyMainAndBurn(uint256 amount, uint256 minTokensOut) internal returns (uint256 tokensBurned) {
        IWOKB(wokb).deposit{value: amount}();
        IERC20(wokb).forceApprove(address(swapRouter), amount);

        tokensBurned = swapRouter.exactInputSingle(
            ISwapRouter02.ExactInputSingleParams({
                tokenIn: wokb,
                tokenOut: mainToken,
                fee: POOL_FEE,
                recipient: address(this),
                amountIn: amount,
                amountOutMinimum: minTokensOut,
                sqrtPriceLimitX96: 0
            })
        );
        if (tokensBurned < minTokensOut) revert Slippage();

        LaunchpadToken(mainToken).burn(tokensBurned);

        totalOkbSpentOnBuybacks += amount;
        totalMainTokenBurned += tokensBurned;
        emit BuybackAndBurn(amount, tokensBurned);
    }

    function _swapQuoteToWokb(address quote, uint256 amount) internal returns (uint256 wokbOut) {
        IERC20(quote).forceApprove(address(swapRouter), amount);
        uint24[3] memory fees = [uint24(500), uint24(3000), uint24(10_000)];
        for (uint256 i = 0; i < fees.length; i++) {
            if (v3Factory.getPool(quote, wokb, fees[i]) == address(0)) continue;
            try swapRouter.exactInputSingle(
                ISwapRouter02.ExactInputSingleParams({
                    tokenIn: quote,
                    tokenOut: wokb,
                    fee: fees[i],
                    recipient: address(this),
                    amountIn: amount,
                    amountOutMinimum: 1,
                    sqrtPriceLimitX96: 0
                })
            ) returns (uint256 out) {
                return out;
            } catch {}
        }

        address[3] memory hops = [USDC, USDG, USDT0];
        for (uint256 h = 0; h < hops.length; h++) {
            address hop = hops[h];
            if (hop == quote) continue;
            for (uint256 i = 0; i < fees.length; i++) {
                if (v3Factory.getPool(quote, hop, fees[i]) == address(0)) continue;
                for (uint256 j = 0; j < fees.length; j++) {
                    if (v3Factory.getPool(hop, wokb, fees[j]) == address(0)) continue;
                    bytes memory path = abi.encodePacked(quote, fees[i], hop, fees[j], wokb);
                    try swapRouter.exactInput(
                        ISwapRouter02.ExactInputParams({
                            path: path,
                            recipient: address(this),
                            amountIn: amount,
                            amountOutMinimum: 1
                        })
                    ) returns (uint256 out) {
                        return out;
                    } catch {}
                }
            }
        }
        revert NoRoute();
    }

    /// @notice Accept native OKB solely from WOKB unwraps during ERC-20 quote buybacks.
    receive() external payable {
        if (msg.sender != wokb) revert OnlyWokb();
    }
}
