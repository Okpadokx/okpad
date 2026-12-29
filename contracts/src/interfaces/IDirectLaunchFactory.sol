// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IDirectLaunchFactory
/// @notice External surface of the deployed OKPad V1 DirectLaunchFactory on X Layer Mainnet (196).
/// @dev Existing protocol callers depend on the first five functions. Additional declarations
///      match public getters and launch entry points on the deployed implementation.
///      `getTokenInfo` returns a contract-defined struct and is intentionally omitted here.
interface IDirectLaunchFactory {
    function isLaunchToken(address token) external view returns (bool);

    function feeRecipientOf(address token) external view returns (address);

    function creatorOf(address token) external view returns (address);

    function creatorNonce(address creator) external view returns (uint256);

    function dividendFactory() external view returns (address);

    function dividendFactoryLocked() external view returns (bool);

    function quoteOf(address token) external view returns (address);

    function extraTaxBpsOf(address token) external view returns (uint16);

    function predictToken(address creator, string calldata name, string calldata symbol, bytes32 salt)
        external
        view
        returns (address);

    function TOTAL_SUPPLY() external view returns (uint256);

    function POOL_FEE() external view returns (uint24);

    function TICK_SPACING() external view returns (int24);

    function MAX_EXTRA_TAX_BPS() external view returns (uint16);

    function MAX_LAUNCH_FEE_OKB() external view returns (uint256);

    function LAUNCH_OBSERVATION_CARDINALITY() external view returns (uint16);

    function PRESET_32() external view returns (uint8);

    function PRESET_100() external view returns (uint8);

    function PRESET_200() external view returns (uint8);

    function launchFeeOKB() external view returns (uint256);


    function tokenCount() external view returns (uint256);

    function tokenAt(uint256 index) external view returns (address);

    function allowedQuoteCount() external view returns (uint256);

    function allowedQuotes(uint256 index) external view returns (address);

    function creatorTokens(address creator) external view returns (address[] memory);

    function recipientTokens(address recipient) external view returns (address[] memory);

    function quoteConfig(address quote)
        external
        view
        returns (bool allowed, uint8 decimals, uint256 preset0, uint256 preset1, uint256 preset2);

    function startingMcForPreset(uint8 preset) external view returns (uint256);

    function startingMcForQuotePreset(address quote, uint8 preset) external view returns (uint256);



    function wokb() external view returns (address);


    function setLaunchFeeOKB(uint256 launchFeeOKB_) external;

    function setQuote(address quote, bool allowed, uint8 decimals, uint256 preset0, uint256 preset1, uint256 preset2)
        external;

    function launch(
        string calldata name,
        string calldata symbol,
        string calldata metadataURI,
        address feeRecipient,
        uint8 preset,
        bytes32 salt,
        uint256 minTokensOut
    ) external payable returns (address token, uint256 positionId, uint256 tokensOut);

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
    ) external payable returns (address token, uint256 positionId, uint256 tokensOut);
}
