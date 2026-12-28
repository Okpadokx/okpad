// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {HolderDividendFactory} from "../src/HolderDividendFactory.sol";
import {HolderDividendPool} from "../src/HolderDividendPool.sol";
import {MockV3Factory, MockWOKB} from "./helpers/OKPadMocks.sol";

contract DividendMockLaunchFactory {
    address public immutable wokb;
    mapping(address => bool) public isLaunchToken;
    mapping(address => address) public feeRecipientOf;
    mapping(address => address) public quoteOf;

    constructor(address wokb_) {
        wokb = wokb_;
    }

    function registerToken(address token, address feeRecipient, address quote) external {
        isLaunchToken[token] = true;
        feeRecipientOf[token] = feeRecipient;
        quoteOf[token] = quote;
    }
}


contract InvMockERC20 is ERC20 {
    constructor(string memory n, string memory s) ERC20(n, s) {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

contract DividendHandler is Test {
    HolderDividendPool public pool;
    FeeRouter public feeRouter;
    InvMockERC20 public launchToken;
    InvMockERC20 public quoteToken;
    address public locker;

    address[4] public actors;
    uint256 public ghostNativeClaimed;
    uint256 public ghostQuoteClaimed;

    constructor(
        HolderDividendPool pool_,
        FeeRouter feeRouter_,
        InvMockERC20 launchToken_,
        InvMockERC20 quoteToken_,
        address locker_,
        address[4] memory actors_
    ) {
        pool = pool_;
        feeRouter = feeRouter_;
        launchToken = launchToken_;
        quoteToken = quoteToken_;
        locker = locker_;
        actors = actors_;
    }

    function stake(uint256 actorSeed, uint256 rawAmount) external {
        address actor = actors[actorSeed % actors.length];
        uint256 bal = launchToken.balanceOf(actor);
        if (bal == 0) return;
        uint256 amount = bound(rawAmount, 1, bal);

        vm.startPrank(actor);
        launchToken.approve(address(pool), amount);
        pool.stake(amount);
        vm.stopPrank();
    }

    function unstake(uint256 actorSeed, uint256 rawAmount) external {
        address actor = actors[actorSeed % actors.length];
        uint256 staked = pool.stakedBalance(actor);
        if (staked == 0) return;
        if (block.number <= pool.lastStakeBlock(actor)) {
            vm.roll(block.number + 1);
        }
        uint256 amount = bound(rawAmount, 1, staked);

        vm.prank(actor);
        pool.unstake(amount);
    }

    function routeNativeFee(uint256 rawFee) external {
        uint256 fee = bound(rawFee, 100, 50 ether);
        vm.deal(locker, fee);
        vm.prank(locker);
        feeRouter.routeFee{value: fee}(address(launchToken), address(pool));
    }

    function routeQuoteFee(uint256 rawFee) external {
        uint256 fee = bound(rawFee, 100, 50_000e6);
        quoteToken.mint(locker, fee);
        vm.startPrank(locker);
        quoteToken.approve(address(feeRouter), fee);
        feeRouter.routeFeeToken(address(launchToken), address(pool), address(quoteToken), fee);
        vm.stopPrank();
    }

    function syncNative() external {
        pool.syncRewards();
    }

    function syncQuote() external {
        pool.syncRewardsToken(address(quoteToken));
    }

    function claimNative(uint256 actorSeed) external {
        address actor = actors[actorSeed % actors.length];
        vm.prank(actor);
        try pool.claim() returns (uint256 paid) {
            ghostNativeClaimed += paid;
        } catch {}
    }

    function claimQuote(uint256 actorSeed) external {
        address actor = actors[actorSeed % actors.length];
        vm.prank(actor);
        try pool.claimToken(address(quoteToken)) returns (uint256 paid) {
            ghostQuoteClaimed += paid;
        } catch {}
    }
}

contract OKPadHolderDividendsInvariantTest is Test {
    address internal owner = address(this);
    address internal treasury = address(0xFEE1);
    address internal locker = address(0x10C4);
    address[4] internal actors = [address(0xA11CE), address(0xB0B), address(0xCA201), address(0xDA7E)];

    HolderDividendPool internal pool;
    FeeRouter internal feeRouter;
    InvMockERC20 internal launchToken;
    InvMockERC20 internal quoteToken;
    DividendHandler internal handler;

    function setUp() public {
        MockWOKB wokb = new MockWOKB();
        MockV3Factory v3Factory = new MockV3Factory();
        DividendMockLaunchFactory launchFactory = new DividendMockLaunchFactory(address(wokb));
        feeRouter = new FeeRouter(owner, treasury, address(wokb), address(0x5A02), address(v3Factory));
        feeRouter.setWiring(address(launchFactory), locker);

        HolderDividendFactory dividendFactory =
            new HolderDividendFactory(address(feeRouter), address(launchFactory));

        launchToken = new InvMockERC20("Inv Token", "INV");
        quoteToken = new InvMockERC20("Quote USD", "QUSD");

        address predicted = dividendFactory.predictPool(address(launchToken));
        launchFactory.registerToken(address(launchToken), predicted, address(quoteToken));
        pool = HolderDividendPool(payable(dividendFactory.deployPool(address(launchToken))));

        for (uint256 i = 0; i < actors.length; i++) {
            launchToken.mint(actors[i], 250_000_000 ether);
        }

        handler = new DividendHandler(pool, feeRouter, launchToken, quoteToken, locker, actors);
        targetContract(address(handler));
    }

    function invariant_NativeSolvencyAndAccounting() public view {
        (, uint256 undist, uint256 totalRec, uint256 totalClaimed, uint256 accBal) = pool.assetState(address(0));

        uint256 sumPending;
        for (uint256 i = 0; i < actors.length; i++) {
            sumPending += pool.pendingRewards(actors[i]);
        }

        assertEq(totalClaimed, handler.ghostNativeClaimed());
        assertEq(accBal, totalRec - totalClaimed);
        assertLe(totalClaimed + sumPending + undist, totalRec);
        assertGe(address(pool).balance, sumPending + undist);
        assertGe(address(pool).balance, accBal);
    }

    function invariant_QuoteSolvencyAndAccounting() public view {
        (, uint256 undist, uint256 totalRec, uint256 totalClaimed, uint256 accBal) =
            pool.assetState(address(quoteToken));

        uint256 sumPending;
        for (uint256 i = 0; i < actors.length; i++) {
            sumPending += pool.pendingRewardsToken(actors[i], address(quoteToken));
        }

        assertEq(totalClaimed, handler.ghostQuoteClaimed());
        assertEq(accBal, totalRec - totalClaimed);
        assertLe(totalClaimed + sumPending + undist, totalRec);
        assertGe(quoteToken.balanceOf(address(pool)), sumPending + undist);
        assertGe(quoteToken.balanceOf(address(pool)), accBal);
    }

    function invariant_TotalStakedMatchesSumOfActors() public view {
        uint256 sumStaked;
        for (uint256 i = 0; i < actors.length; i++) {
            sumStaked += pool.stakedBalance(actors[i]);
        }
        assertEq(pool.totalStaked(), sumStaked);
        assertGe(launchToken.balanceOf(address(pool)), pool.totalStaked());
    }
}
