// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BurnMap} from "../../src/addons/BurnMap.sol";
import {BurnMapCommand} from "../../src/addons/BurnMapCommand.sol";
import {IBurnMap} from "../../src/addons/IBurnMap.sol";
import {BurnMapManifests} from "../../script/DeployBurnMap.s.sol";
import {VerifyBurnMap} from "../../script/VerifyBurnMap.s.sol";
import {BurnMapBase} from "./BurnMapBase.sol";

contract ManifestReader is BurnMapManifests {
    function read() external view returns (IBurnMap.Suite[] memory) {
        return _suites();
    }
}

contract BurnMapScriptsTest is BurnMapBase {
    function test_manifests_nameTwoDifferentSuites() public {
        IBurnMap.Suite[] memory s = new ManifestReader().read();
        string memory v16 = vm.readFile("../deployments/xlayer-196-v1-6.json");
        assertEq(s[0].factory, vm.parseJsonAddress(v16, ".contracts.DirectLaunchFactory"));
        assertTrue(s[0].factory != s[1].factory && s[0].taxRouter != s[1].taxRouter);
    }

    function test_verify_acceptsTheRealCode_rejectsAnythingElse() public {
        VerifyBurnMap v = new VerifyBurnMap();
        address command = address(new BurnMapCommand(map));
        v.check(address(map), command, _suites());

        IBurnMap.Suite[] memory swapped = _suites();
        (swapped[0], swapped[1]) = (swapped[1], swapped[0]);
        vm.expectRevert(bytes("factories or tax routers"));
        v.check(address(map), command, swapped);

        address other = address(new BurnMapCommand(new BurnMap(_suites(), address(wokb), address(router))));
        vm.expectRevert(bytes("BurnMapCommand code"));
        v.check(address(map), other, _suites());

        bytes memory code = address(map).code;
        code[code.length / 2] ^= 0x01;
        vm.etch(address(map), code);
        vm.expectRevert(bytes("BurnMap code"));
        v.check(address(map), command, _suites());
        vm.expectRevert(bytes("no code at BURN_MAP"));
        v.check(address(1234), command, _suites());
    }
}
