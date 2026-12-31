// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IDirectLaunchFactory
/// @notice External surface of the deployed OKPad V1 DirectLaunchFactory on X Layer Mainnet (196).
/// @dev Existing protocol callers depend on the first five functions. Additional declarations
///      match public getters and launch entry points on the deployed implementation.
///      `getTokenInfo` returns a contract-defined struct and is intentionally omitted here.
interface IDirectLaunchFactory {
    /// @notice Whether an address is a token launched by this factory.
    /// @dev Anyone can call. Never reverts.
    function isLaunchToken(address token) external view returns (bool);

    /// @notice Address that receives a launch token's creator fee share.
    /// @dev Anyone can call. Never reverts.
    function feeRecipientOf(address token) external view returns (address);

    /// @notice Creator of a launch token, or zero if the token was not launched here.
    /// @dev Anyone can call. Never reverts.
    function creatorOf(address token) external view returns (address);

    /// @notice Number of launches a creator has made. Used in the token address salt.
    /// @dev Anyone can call. Never reverts.
    function creatorNonce(address creator) external view returns (uint256);

    /// @notice HolderDividendFactory used to deploy dividend pools, or zero until set.
    /// @dev Anyone can call. Never reverts.
    function dividendFactory() external view returns (address);

    /// @notice Whether the dividend factory has been set. Once true, it can never change.
    /// @dev Anyone can call. Never reverts.
    function dividendFactoryLocked() external view returns (bool);

    /// @notice Quote asset of a launch token.
    /// @dev Anyone can call. Never reverts.
    function quoteOf(address token) external view returns (address);

    /// @notice Extra tax of a launch token in basis points, charged only on trades through TaxRouter.
    /// @dev Anyone can call. Never reverts.
    function extraTaxBpsOf(address token) external view returns (uint16);

    /// @notice Predicts the address of the creator's next token with this name, symbol, and salt.
    /// @dev Anyone can call. The result uses the creator's current nonce, so it changes after the creator launches.
    /// @param creator Address that will launch the token.
    /// @param name Token name.
    /// @param symbol Token symbol.
    /// @param salt Creator-chosen salt.
    /// @return Predicted token address.
    /// @dev Reverts with ZeroAddress if the token deployer has no factory set.
    function predictToken(address creator, string calldata name, string calldata symbol, bytes32 salt)
        external
        view
        returns (address);

    /// @notice Fixed supply of every launch token, 1,000,000,000 tokens with 18 decimals.
    /// @dev Anyone can call. Never reverts.
    function TOTAL_SUPPLY() external view returns (uint256);

    /// @notice Uniswap V3 fee tier of every launch pool, 10,000 (1%).
    /// @dev Anyone can call. Never reverts.
    function POOL_FEE() external view returns (uint24);

    /// @notice Tick spacing of the 1% pool fee tier, 200.
    /// @dev Anyone can call. Never reverts.
    function TICK_SPACING() external view returns (int24);

    /// @notice Highest extra tax a launch can set, 500 bps (5%).
    /// @dev Anyone can call. Never reverts.
    function MAX_EXTRA_TAX_BPS() external view returns (uint16);

    /// @notice Highest launch fee the owner can set, 1 OKB.
    /// @dev Anyone can call. Never reverts.
    function MAX_LAUNCH_FEE_OKB() external view returns (uint256);

    /// @notice Price observation slots requested on each new launch pool, 300.
    /// @dev Anyone can call. Never reverts.
    function LAUNCH_OBSERVATION_CARDINALITY() external view returns (uint16);

    /// @notice Starting market cap preset 0.
    /// @dev Anyone can call. Never reverts.
    function PRESET_32() external view returns (uint8);

    /// @notice Starting market cap preset 1.
    /// @dev Anyone can call. Never reverts.
    function PRESET_100() external view returns (uint8);

    /// @notice Starting market cap preset 2.
    /// @dev Anyone can call. Never reverts.
    function PRESET_200() external view returns (uint8);

    /// @notice Current launch fee in OKB, paid to the platform treasury on every launch.
    /// @dev Anyone can call. Never reverts.
    function launchFeeOKB() external view returns (uint256);


    /// @notice Number of tokens launched by this factory.
    /// @dev Anyone can call. Never reverts.
    function tokenCount() external view returns (uint256);

    /// @notice Launch token at `index` in launch order.
    /// @dev Anyone can call.
    /// @param index Zero-based index, lower than `tokenCount()`.
    /// @return Launch token address.
    /// @dev Reverts with a panic if `index` is not lower than `tokenCount()`.
    function tokenAt(uint256 index) external view returns (address);

    /// @notice Number of quote assets that have ever been allowed, including ones later disallowed.
    /// @dev Anyone can call. Never reverts.
    function allowedQuoteCount() external view returns (uint256);

    /// @notice Quote asset at an index among quotes that have ever been allowed. Check `quoteConfig` to see if it is still allowed.
    /// @dev Anyone can call. Never reverts.
    function allowedQuotes(uint256 index) external view returns (address);

    /// @notice All tokens launched by a creator.
    /// @dev Anyone can call. Never reverts.
    function creatorTokens(address creator) external view returns (address[] memory);

    /// @notice All launch tokens whose creator fee share goes to a fee recipient.
    /// @dev Anyone can call. Never reverts.
    function recipientTokens(address recipient) external view returns (address[] memory);

    /// @notice Configuration of a quote asset.
    /// @dev Anyone can call. Never reverts.
    /// @param quote Quote asset to look up.
    /// @return allowed Whether launches against this quote are currently allowed.
    /// @return decimals Decimals of the quote asset.
    /// @return preset0 Starting market cap for preset 0, in quote units.
    /// @return preset1 Starting market cap for preset 1, in quote units.
    /// @return preset2 Starting market cap for preset 2, in quote units.
    function quoteConfig(address quote)
        external
        view
        returns (bool allowed, uint8 decimals, uint256 preset0, uint256 preset1, uint256 preset2);

    /// @notice Starting market cap in OKB for a preset of WOKB-quoted launches.
    /// @dev Anyone can call.
    /// @param preset Preset index: 0, 1, or 2.
    /// @return Starting market cap in OKB.
    /// @dev Reverts if WOKB is not an allowed quote, or if `preset` is above 2.
    function startingMcForPreset(uint8 preset) external view returns (uint256);

    /// @notice Starting market cap, in units of `quote`, for a preset of launches against that quote.
    /// @dev Anyone can call.
    /// @param quote Quote asset.
    /// @param preset Preset index: 0, 1, or 2.
    /// @return Starting market cap in quote units.
    /// @dev Reverts if `quote` is not allowed, or if `preset` is above 2.
    function startingMcForQuotePreset(address quote, uint8 preset) external view returns (uint256);



    /// @notice Wrapped OKB, the default quote asset.
    /// @dev Anyone can call. Never reverts.
    function wokb() external view returns (address);


    /// @notice Sets the OKB launch fee charged on future launches. It can be set to 0 and at most `MAX_LAUNCH_FEE_OKB` (1 OKB).
    /// @dev Only the owner can call.
    /// @param launchFeeOKB_ New launch fee in wei, from 0 to `MAX_LAUNCH_FEE_OKB`.
    /// @dev Reverts if the caller is not the owner, and if `launchFeeOKB_` is above `MAX_LAUNCH_FEE_OKB`.
    function setLaunchFeeOKB(uint256 launchFeeOKB_) external;

    /// @notice Allows or disallows a quote asset and sets its decimals and three starting market cap presets.
    /// @dev Only the owner can call.
    /// @param quote Quote asset address.
    /// @param allowed True to allow launches against this quote, false to disallow.
    /// @param decimals Decimals of the quote asset.
    /// @param preset0 Starting market cap for preset 0, in quote units.
    /// @param preset1 Starting market cap for preset 1, in quote units.
    /// @param preset2 Starting market cap for preset 2, in quote units.
    /// @dev Reverts if the caller is not the owner, if `quote` is zero, and if `allowed` is true and any preset is zero.
    function setQuote(address quote, bool allowed, uint8 decimals, uint256 preset0, uint256 preset1, uint256 preset2)
        external;

    /// @notice Launches a token into a 1% WOKB pool whose LP position is locked forever in LpLocker. `msg.value` pays
    ///         the launch fee, and any extra OKB is an initial buy for the creator.
    /// @dev Anyone can call with OKB.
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
    /// @dev Reverts for bad strings, a disallowed quote, a bad preset, too little OKB, a used token address,
    ///      a pool not at the expected price, a treasury that rejects the fee, or an initial buy below `minTokensOut`.
    function launch(
        string calldata name,
        string calldata symbol,
        string calldata metadataURI,
        address feeRecipient,
        uint8 preset,
        bytes32 salt,
        uint256 minTokensOut
    ) external payable returns (address token, uint256 positionId, uint256 tokensOut);

    /// @notice Launches a token against an allowed quote asset into a 1% pool whose LP position is locked forever.
    ///         The launch fee is paid in OKB. An optional initial buy is paid in the quote asset, or in OKB for WOKB quotes.
    /// @dev Anyone can call. The extra tax is fixed at launch and is charged only on trades through TaxRouter.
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
    /// @dev Reverts for bad strings, a tax above 5%, a disallowed quote, a bad preset, too little OKB, extra OKB on a
    ///      non-WOKB launch, a used token address, a pool not at the expected price, a treasury that rejects the fee,
    ///      or an initial buy below `minTokensOut`.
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
