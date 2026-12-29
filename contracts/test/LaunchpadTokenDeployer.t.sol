// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {LaunchpadToken} from "../src/LaunchpadToken.sol";
import {LaunchpadTokenDeployer} from "../src/LaunchpadTokenDeployer.sol";
import {DirectLaunchFactory} from "../src/DirectLaunchFactory.sol";
import {FeeRouter} from "../src/FeeRouter.sol";
import {LpLocker} from "../src/LpLocker.sol";
import {ILaunchpadToken} from "../src/interfaces/ILaunchpadToken.sol";
import {ILaunchpadTokenDeployer} from "../src/interfaces/ILaunchpadTokenDeployer.sol";
import {IHolderDividendFactory} from "../src/interfaces/IHolderDividendFactory.sol";
import {IHolderDividendPool} from "../src/interfaces/IHolderDividendPool.sol";
import {
    MockWOKB,
    MockV3Factory,
    MockPositionManager,
    MockSwapRouter
} from "./helpers/OKPadMocks.sol";

contract MockAutoDividendPool {
    struct HookCall {
        address from;
        address to;
        uint256 value;
    }

    HookCall[] public calls;

    function onTokenTransfer(address from, address to, uint256 value) external {
        calls.push(HookCall({from: from, to: to, value: value}));
    }

    function callCount() external view returns (uint256) {
        return calls.length;
    }
}

contract MockAutoDividendFactory {
    address public immutable launchFactory;
    mapping(address => address) public predictedPools;
    address public lastToken;
    address public lastV3Pool;
    address public lastQuote;
    uint256 public deployCalls;

    constructor(address launchFactory_) {
        launchFactory = launchFactory_;
    }

    function setPredictedPool(address token, address pool) external {
        predictedPools[token] = pool;
    }

    function predictPool(address launchToken) external view returns (address) {
        address existing = predictedPools[launchToken];
        if (existing != address(0)) return existing;
        return address(uint160(uint256(keccak256(abi.encodePacked("mock-pool", launchToken)))));
    }

    function deployPoolForLaunch(address launchToken, address v3Pool, address quote) external returns (address pool) {
        require(msg.sender == launchFactory, "OnlyLaunchFactory");
        lastToken = launchToken;
        lastV3Pool = v3Pool;
        lastQuote = quote;
        deployCalls++;
        pool = predictedPools[launchToken];
        if (pool == address(0)) {
            pool = address(new MockAutoDividendPool());
            predictedPools[launchToken] = pool;
        }
    }
}

contract LaunchpadTokenDeployerTest is Test {
    address internal owner = makeAddr("owner");
    address internal attacker = makeAddr("attacker");
    address internal treasury = makeAddr("treasury");
    address internal creator = makeAddr("creator");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    MockWOKB internal wokb;
    MockV3Factory internal v3Factory;
    MockPositionManager internal npm;
    MockSwapRouter internal swapRouter;
    FeeRouter internal feeRouter;
    LpLocker internal locker;
    LaunchpadTokenDeployer internal tokenDeployer;
    DirectLaunchFactory internal factory;

    function setUp() public {
        wokb = new MockWOKB();
        v3Factory = new MockV3Factory();
        npm = new MockPositionManager(v3Factory);
        swapRouter = new MockSwapRouter(address(wokb));

        vm.startPrank(owner);
        feeRouter = new FeeRouter(owner, treasury, address(wokb), address(swapRouter), address(v3Factory));
        locker = new LpLocker(owner, address(npm), address(wokb), address(swapRouter), address(feeRouter));
        tokenDeployer = new LaunchpadTokenDeployer(owner);
        factory = new DirectLaunchFactory(
            owner,
            address(feeRouter),
            address(locker),
            address(npm),
            address(v3Factory),
            address(swapRouter),
            address(wokb),
            address(tokenDeployer)
        );
        tokenDeployer.setFactory(address(factory));
        locker.setFactory(address(factory));
        feeRouter.setWiring(address(factory), address(locker));
        vm.stopPrank();

        vm.deal(creator, 10 ether);
    }

    function test_SetFactory_GuardedAgainstFrontRunning() public {
        LaunchpadTokenDeployer fresh = new LaunchpadTokenDeployer(owner);

        // Attacker cannot front-run setFactory
        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, attacker));
        fresh.setFactory(attacker);

        // Predict reverts while unlocked
        vm.expectRevert(ILaunchpadTokenDeployer.ZeroAddress.selector);
        fresh.predict("Test", "TST", bytes32(uint256(1)));

        // Deploy reverts while unlocked
        vm.expectRevert(ILaunchpadTokenDeployer.OnlyFactory.selector);
        fresh.deploy("Test", "TST", bytes32(uint256(1)));

        // Zero address rejected
        vm.prank(owner);
        vm.expectRevert(ILaunchpadTokenDeployer.ZeroAddress.selector);
        fresh.setFactory(address(0));

        // Owner sets once and locks permanently
        vm.prank(owner);
        fresh.setFactory(address(factory));
        assertEq(fresh.factory(), address(factory));
        assertTrue(fresh.factoryLocked());

        vm.prank(owner);
        vm.expectRevert(ILaunchpadTokenDeployer.FactoryAlreadySet.selector);
        fresh.setFactory(address(factory));
    }

    function test_Deploy_OnlyFactoryAndMatchesCreate2Prediction() public {
        bytes32 userSalt = bytes32(uint256(42));
        vm.prank(attacker);
        vm.expectRevert(ILaunchpadTokenDeployer.OnlyFactory.selector);
        tokenDeployer.deploy("Alpha", "ALP", userSalt);

        address predicted = factory.predictToken(creator, "Alpha", "ALP", userSalt);
        // Independent CREATE2 computation using tokenDeployer as deployer and factory as constructor arg
        bytes32 deploySalt = keccak256(abi.encode(creator, userSalt, factory.creatorNonce(creator)));
        bytes32 initCodeHash = keccak256(
            abi.encodePacked(type(LaunchpadToken).creationCode, abi.encode("Alpha", "ALP", address(factory)))
        );
        address expectedCreate2 = address(
            uint160(uint256(keccak256(abi.encodePacked(hex"ff", address(tokenDeployer), deploySalt, initCodeHash))))
        );
        assertEq(predicted, expectedCreate2);

        vm.prank(creator);
        (address token,,) = factory.launch{value: 0.01 ether}("Alpha", "ALP", "ipfs://a", creator, 0, userSalt, 0);
        assertEq(token, predicted);
        assertEq(LaunchpadToken(token).factory(), address(factory));
        assertEq(LaunchpadToken(token).dividendPool(), address(0));
    }

    function test_LaunchpadToken_SetDividendPoolAndTransferHook() public {
        LaunchpadToken tok = new LaunchpadToken("Hooked", "HK", address(this));
        assertEq(tok.factory(), address(this));
        assertEq(tok.dividendPool(), address(0));
        assertEq(tok.balanceOf(address(this)), tok.MAX_SUPPLY());

        // Non-factory cannot wire dividendPool
        vm.prank(attacker);
        vm.expectRevert(ILaunchpadToken.OnlyFactory.selector);
        tok.setDividendPool(address(0x1234));

        // Zero address rejected
        vm.expectRevert(ILaunchpadToken.ZeroAddress.selector);
        tok.setDividendPool(address(0));

        // Wire mock pool
        MockAutoDividendPool mockPool = new MockAutoDividendPool();
        tok.setDividendPool(address(mockPool));
        assertEq(tok.dividendPool(), address(mockPool));
        assertEq(mockPool.callCount(), 0); // initial mint did not invoke hook

        // Second call reverts
        vm.expectRevert(ILaunchpadToken.DividendPoolAlreadySet.selector);
        tok.setDividendPool(address(mockPool));

        // Transfer invokes onTokenTransfer(from, to, value)
        tok.transfer(alice, 1_000 ether);
        assertEq(mockPool.callCount(), 1);
        (address from0, address to0, uint256 val0) = mockPool.calls(0);
        assertEq(from0, address(this));
        assertEq(to0, alice);
        assertEq(val0, 1_000 ether);

        // Burn also invokes onTokenTransfer(alice, address(0), value)
        vm.prank(alice);
        tok.burn(250 ether);
        assertEq(mockPool.callCount(), 2);
        (address from1, address to1, uint256 val1) = mockPool.calls(1);
        assertEq(from1, alice);
        assertEq(to1, address(0));
        assertEq(val1, 250 ether);
    }

    function test_DirectLaunchFactory_WiresAutoDividendPoolAndFiresHookOnTransfers() public {
        MockAutoDividendFactory mockDivFactory = new MockAutoDividendFactory(address(factory));
        vm.prank(owner);
        factory.setDividendFactory(address(mockDivFactory));

        // Case 1: feeRecipient == dividendFactory
        bytes32 salt1 = bytes32(uint256(100));
        address pred1 = factory.predictToken(creator, "AutoDiv1", "AD1", salt1);
        MockAutoDividendPool pool1 = new MockAutoDividendPool();
        mockDivFactory.setPredictedPool(pred1, address(pool1));

        vm.prank(creator);
        (address tok1,,) = factory.launch{value: 0.01 ether}(
            "AutoDiv1", "AD1", "ipfs://1", address(mockDivFactory), 0, salt1, 0
        );
        assertEq(tok1, pred1);
        assertEq(factory.feeRecipientOf(tok1), address(pool1));
        assertEq(LaunchpadToken(tok1).dividendPool(), address(pool1));
        assertEq(mockDivFactory.deployCalls(), 1);
        assertEq(mockDivFactory.lastToken(), tok1);
        assertEq(mockDivFactory.lastQuote(), address(wokb));
        // Mint + LP lock happened before setDividendPool => 0 hook calls at launch
        assertEq(pool1.callCount(), 0);

        // Subsequent transfer out of MockPositionManager fires onTokenTransfer
        vm.prank(address(npm));
        LaunchpadToken(tok1).transfer(creator, 500_000 ether);
        assertEq(pool1.callCount(), 1);
        (address f0, address t0, uint256 v0) = pool1.calls(0);
        assertEq(f0, address(npm));
        assertEq(t0, creator);
        assertEq(v0, 500_000 ether);

        // Case 2: feeRecipient == predictPool(predicted)
        bytes32 salt2 = bytes32(uint256(200));
        address pred2 = factory.predictToken(creator, "AutoDiv2", "AD2", salt2);
        MockAutoDividendPool pool2 = new MockAutoDividendPool();
        mockDivFactory.setPredictedPool(pred2, address(pool2));

        vm.prank(creator);
        (address tok2,,) = factory.launch{value: 0.01 ether}(
            "AutoDiv2", "AD2", "ipfs://2", address(pool2), 0, salt2, 0
        );
        assertEq(tok2, pred2);
        assertEq(factory.feeRecipientOf(tok2), address(pool2));
        assertEq(LaunchpadToken(tok2).dividendPool(), address(pool2));
        assertEq(mockDivFactory.deployCalls(), 2);
        assertEq(pool2.callCount(), 0);
    }
}
