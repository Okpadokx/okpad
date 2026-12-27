// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {FeeRouter} from "../src/FeeRouter.sol";

contract MockFactory {
    mapping(address => bool) public isLaunchToken;
    mapping(address => address) public feeRecipientOf;

    function register(address token, address recipient) external {
        isLaunchToken[token] = true;
        feeRecipientOf[token] = recipient;
    }
}

contract FeeRouterHandler is Test {
    FeeRouter public router;
    address public locker;
    address public treasury;
    address[] public creators;
    address[] public tokens;
    uint256 public ghostRouted;
    uint256 public ghostCreatorClaimed;
    uint256 public ghostTreasuryClaimed;

    constructor(FeeRouter router_, address locker_, address treasury_, address[] memory creators_, address[] memory tokens_) {
        router = router_;
        locker = locker_;
        treasury = treasury_;
        creators = creators_;
        tokens = tokens_;
    }

    function route(uint256 tokenSeed, uint96 amount) external {
        uint256 fee = bound(uint256(amount), 1, 20 ether);
        uint256 idx = tokenSeed % tokens.length;
        vm.deal(locker, fee);
        vm.prank(locker);
        router.routeFee{value: fee}(tokens[idx], creators[idx]);
        ghostRouted += fee;
    }

    function claimCreator(uint256 seed) external {
        address creator = creators[seed % creators.length];
        uint256 amount = router.creatorFees(creator);
        if (amount == 0) return;
        vm.prank(creator);
        router.claimCreatorFees();
        ghostCreatorClaimed += amount;
    }

    function claimTreasury() external {
        uint256 amount = router.treasuryFees();
        if (amount == 0) return;
        vm.prank(treasury);
        router.claimTreasuryFees();
        ghostTreasuryClaimed += amount;
    }

    function spoof(address caller, uint96 amount) external {
        if (caller == locker || caller == address(router)) return;
        vm.deal(caller, uint256(amount) + 1);
        vm.prank(caller);
        try router.routeFee{value: uint256(amount) + 1}(tokens[0], creators[0]) {} catch {}
    }
}

contract FeeRouterInvariantTest is Test {
    FeeRouter internal router;
    MockFactory internal factory;
    FeeRouterHandler internal handler;
    address internal treasury = address(0xFEE);
    address internal locker = address(0x10CC);
    address[] internal creators;
    address[] internal tokens;

    function setUp() public {
        factory = new MockFactory();
        creators.push(address(0xA11));
        creators.push(address(0xB22));
        tokens.push(address(0xAAA1));
        tokens.push(address(0xBBB2));
        factory.register(tokens[0], creators[0]);
        factory.register(tokens[1], creators[1]);

        router = new FeeRouter(address(this), treasury, address(0xB0B), address(0x5A9), address(0xFACA));
        router.setWiring(address(factory), locker);
        handler = new FeeRouterHandler(router, locker, treasury, creators, tokens);
        targetContract(address(handler));
    }

    function invariant_BalanceCoversOutstandingClaims() public view {
        uint256 outstanding = router.creatorFees(creators[0]) + router.creatorFees(creators[1]) + router.treasuryFees()
            + router.pendingBuybackOKB();
        assertGe(address(router).balance, outstanding);
    }

    function invariant_TotalFeeConservation() public view {
        assertEq(
            router.totalFeesCollected(),
            router.totalCreatorFeesAccrued() + router.totalTreasuryFeesAccrued() + router.pendingBuybackOKB()
                + router.totalOkbSpentOnBuybacks()
        );
        assertEq(router.totalFeesCollected(), handler.ghostRouted());
        assertEq(
            router.totalCreatorFeesAccrued(),
            router.creatorFees(creators[0]) + router.creatorFees(creators[1]) + handler.ghostCreatorClaimed()
        );
        assertEq(router.totalTreasuryFeesAccrued(), router.treasuryFees() + handler.ghostTreasuryClaimed());
    }
}
