// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {BurnMap} from "../../src/addons/BurnMap.sol";
import {IBurnMap} from "../../src/addons/IBurnMap.sol";
import {DirectLaunchFactory} from "../../src/DirectLaunchFactory.sol";
import {FeeRouter} from "../../src/FeeRouter.sol";
import {LpLocker} from "../../src/LpLocker.sol";
import {TaxRouter} from "../../src/TaxRouter.sol";
import {LaunchpadTokenDeployer} from "../../src/LaunchpadTokenDeployer.sol";
import {RealV3Base} from "../helpers/RealV3Base.sol";

/// OKPad V1.6 from source and OKPad V1.5 from its release bytecode on one real Uniswap V3, with one BurnMap over both.
/// The V1.5 fixtures are built from commit 314ccb0 with the repository's settings.
abstract contract BurnMapBase is RealV3Base {
    address internal constant DEAD = 0x000000000000000000000000000000000000dEaD;
    uint256 internal constant MIN = 0.005 ether;
    uint256 internal constant NO_LIMIT = type(uint256).max;

    BurnMap internal map;
    DirectLaunchFactory internal factory15;
    TaxRouter internal taxRouter15;
    FeeRouter internal feeRouter15;
    address internal alice = address(0xA11CE);
    address internal bob = address(0xB0B);

    function setUp() public virtual override {
        super.setUp();
        _deployV15();
        map = new BurnMap(_suites(), address(wokb), address(router));
        vm.deal(alice, 100_000 ether);
        vm.deal(bob, 100_000 ether);
    }

    function _create15(string memory name, bytes memory args) private returns (address a) {
        bytes memory code =
            abi.encodePacked(vm.parseBytes(vm.readFile(string.concat("test/fixtures/v1_5/", name, ".hex"))), args);
        assembly {
            a := create(0, add(code, 0x20), mload(code))
        }
        require(a != address(0), name);
    }

    function _deployV15() private {
        address me = address(this);
        address w = address(wokb);
        feeRouter15 = FeeRouter(payable(_create15("FeeRouter", abi.encode(me, address(0xFEE), w, router, v3f))));
        LpLocker locker15 = LpLocker(payable(_create15("LpLocker", abi.encode(me, npm, w, router, feeRouter15))));
        LaunchpadTokenDeployer deployer15 = LaunchpadTokenDeployer(_create15("LaunchpadTokenDeployer", abi.encode(me)));
        factory15 = DirectLaunchFactory(
            payable(_create15(
                    "DirectLaunchFactory", abi.encode(me, feeRouter15, locker15, npm, v3f, router, w, deployer15)
                ))
        );
        deployer15.setFactory(address(factory15));
        taxRouter15 = TaxRouter(payable(_create15("TaxRouter", abi.encode(factory15, feeRouter15, router, w))));
        locker15.setFactory(address(factory15));
        feeRouter15.setWiring(address(factory15), address(locker15));
        feeRouter15.setTaxRouter(address(taxRouter15));
    }

    function _suites() internal view returns (IBurnMap.Suite[] memory s) {
        s = new IBurnMap.Suite[](2);
        s[0] = IBurnMap.Suite(address(factory), address(taxRouter));
        s[1] = IBurnMap.Suite(address(factory15), address(taxRouter15));
    }

    /// OKB coin of either version.
    function _okbCoin(DirectLaunchFactory f, uint16 tax, bool wantToken0) internal returns (address tk) {
        uint256 fee = f.launchFeeOKB();
        while (true) {
            bytes32 salt = bytes32(saltSeed++);
            if ((f.predictToken(creator, "T", "T", salt) < address(wokb)) != wantToken0) continue;
            vm.prank(creator);
            (tk,,) = f.launchQuoted{value: fee}("T", "T", "u", address(0), 0, salt, 0, address(wokb), tax, 0);
            return tk;
        }
    }

    function _take(address who, uint16 tile, address coin, uint256 value) internal returns (uint256) {
        vm.prank(who);
        return map.take{value: value}(tile, coin, NO_LIMIT, 1, block.timestamp);
    }

    function _dead(address coin) internal view returns (uint256) {
        return IERC20(coin).balanceOf(DEAD);
    }

    function _tile(uint16 id) internal view returns (IBurnMap.Tile memory) {
        return map.tiles(id, 1)[0];
    }

    /// Nothing may stay in the map or in the routers it uses.
    function _assertEmpty(address coin) internal view {
        assertEq(address(map).balance, 0, "map OKB");
        assertEq(wokb.balanceOf(address(map)), 0, "map WOKB");
        assertEq(IERC20(coin).balanceOf(address(map)), 0, "map coins");
        assertEq(address(router).balance, 0, "router OKB");
        assertEq(wokb.balanceOf(address(router)), 0, "router WOKB");
        assertEq(wokb.balanceOf(address(taxRouter)) + wokb.balanceOf(address(taxRouter15)), 0, "tax router WOKB");
    }
}
