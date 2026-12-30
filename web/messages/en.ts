/**
 * Every piece of text the website shows, in English. messages/zh-CN.ts holds the same keys in
 * Simplified Chinese. Add new text here first, then translate it there.
 *
 * {name} placeholders are filled in by t(). Keep them unchanged in every language.
 */
export const en = {
  lang: {
    switchLabel: "Language",
    en: "English",
    zh: "中文",
    toEn: "Switch to English",
    toZh: "切换到中文"
  },
  docs_DocsComponents: {
    contract: "Contract",
    addressOnXLayer: "Address on X Layer",
    oklink: "OKLink ↗",
    sourceCode: "Source code ↗",
    onThisPage: "On this page",
    sections: "({v0} sections)",
    guide: "Guide",
    reference: "Reference",
    resources: "Resources",
    githubRepository: "GitHub Repository ↗"
  },
  docs_page: {
    howWorks: "How {v0} works",
    letsAnyoneLaunchAToken: "{v0} lets anyone launch a token on X Layer and trade it right away. Each token gets its own Uniswap V3 pool, the liquidity is locked, and the creator earns a share of every trade.",
    peopleCopyCryptoSitesTo: "People copy crypto sites to steal from visitors. Before you connect a wallet, compare what you see with this list.",
    everyAddressIsUnderContract: "Every address is under <t0>Contract addresses</t0>. Before your wallet opens, OKPad shows which contract you are about to use. It should match the one in your wallet.",
    openTheLaunchForm: "Open the launch form",
    theNameTickerArtworkLinks: "The name, ticker, artwork, links, pair, tax and who earns the fees. The supply starts at 1,000,000,000 and can never grow. The token has no owner, and nobody can pause it or block a wallet.",
    okbPaidOnceToOkpad: "{v0} OKB, paid once to OKPad. The launch form shows the current fee before you confirm.",
    everyTradePaysThePool: "Every trade pays the pool's {v0} fee. Tokens with a tax cost that much more when traded on OKPad.",
    everyBuyAndSellPays: "Every buy and sell pays a {v0} fee to the token's pool. The creator side gets {v1} of that fee, for as long as people trade the token.",
    forExample10000Of: "For example, $10,000 of trading makes $100 in pool fees. $70 of that is for the creator, $20 is set aside for buybacks and $10 goes to OKPad.",
    feesBuildUpInThe: "Fees build up in the pool until someone collects them. On the Earn tab, press Collect pool fees, then Claim creator fees. Each one is a transaction. OKB pairs pay in OKB. Other pairs pay in the coin the token is paired with.",
    someFeesArriveAsYour: "Some fees arrive as your own token. The contract sells them for the paired coin, but only at a fair recent price. If it can't check the price, or there isn't enough in the pool, that part waits and is tried again later.",
    aCreatorCanAddA: "A creator can add a tax of 1% to 5% at launch. Most tokens don't need one. It comes on top of the {v0} pool fee, is split the same way ({v1} to the creator side), and can't be raised, lowered or removed later.",
    theTaxOnlyAppliesTo: "<t0>The tax only applies to trades made through OKPad.</t0> The token is a normal token with nothing built into its transfers, so anyone who trades directly on Uniswap, or through an app that does, skips the tax and pays only the {v0} pool fee.",
    atLaunchACreatorCan: "At launch, a creator can send their whole {v0} share to the people holding the token. The creator wallet then earns no creator fees, though it still gets paid as a holder for any tokens it keeps. You don't stake or sign up. You just hold the token.",
    feesArePaidInRounds: "Fees are paid in rounds. Your part of a round depends on how many tokens you hold and for how long. Someone who holds 1,000 tokens for the full round gets the same as someone who holds 2,000 for half of it.",
    aRoundLastsAtLeast: "A round lasts at least 5 minutes and stays open until enough fees have come in. OKPad's bot closes rounds and sends the money, usually once a round has about $1.50 in it and your part is at least about $0.15. Smaller amounts wait and add up.",
    lpIsTheLiquidityThe: "LP is the liquidity: the tokens and coins in the pool that people trade against. On many launchpads the creator can take it out and leave holders with nothing to sell into.",
    onThePoolPositionGoes: "On {v0}, the pool position goes to a contract called <t0>LpLocker</t0> during the launch. That contract has no function to withdraw it or move it, for the creator or for OKPad. It can only collect the trading fees.",
    tokensTradeOnUniswapV3: "Tokens trade on Uniswap V3 from the first block. There is no bonding curve to fill and no later move to another exchange. You can use the Trade tab, a token's own page, or any app that supports Uniswap V3 on X Layer.",
    thereIsNoIndependentThird: "<t0>There is no independent third-party audit yet.</t0> The contracts were tested and reviewed by the people who build OKPad, which is not the same thing.",
    okpadSOwnerKeyCan: "OKPad's owner key can change the launch fee, turn pairs on or off for new launches, pick the one official token that buybacks buy, and adjust how buybacks run. It can't take locked liquidity, your tokens, unclaimed fees or payouts, or change a token that is already launched. <t0>Every owner power</t0>",
    theLongerListWithThe: "The longer list, with the technical limits, is in <t0>Known risks</t0>. Found a bug? Follow the <t1>security policy</t1> and report it privately.",
    thePoolFeeAndAny: "The {v0} pool fee and any token tax are split the same way by the FeeRouter contract. Nobody can change the split.",
    ifSomeoneOffersYouAn: "If someone offers you an official OKPad token today, it is not real.",
    referralsAreNotActiveNothing: "Referrals are not active. Nothing is paid for inviting people. <t0>Analytics</t0> shows the fees collected so far.",
    contractsCanTBeEdited: "Contracts can't be edited after they are deployed, so a token stays on the version that launched it. Older tokens keep trading, their liquidity stays locked, and their fees and payouts can still be claimed here. OKPad picks the right contracts for each token.",
    networkUniswapAndTreasuryAddresses: "Network, Uniswap and treasury addresses",
    allCoinsYouCanPair: "All {v0} coins you can pair with",
    fullGuidesIntegrateContractsAnd: "Full guides: <t0>Integrate</t0>, <t1>Contracts</t1> and <t2>Holder dividends</t2>."
  },
  moderate_page: {
    tokenModeration: "Token moderation",
    onlyTheOkpadOwnerWallet: "Only the OKPad owner wallet can load reports, hide tokens, show a site notice or pause launching and buying on this website."
  },
  notfound: {
    theLinkMayBeOld: "The link may be old or mistyped. To open a token or a wallet, search for its address from the home page."
  },
  profile_address_notfound: {
    profileLinksEndWithA: "Profile links end with a full wallet address: 0x followed by 40 letters and numbers. Copy the address again and make sure nothing is cut off."
  },
  referrals_page: {
    referrals: "Referrals",
    referralsAreComingSoonAnd: "<t0>Referrals are coming soon and not active yet.</t0> Nothing is paid for inviting people right now. You can pick a code early if you like, but you don't need one to use OKPad."
  },
  token_address_notfound: {
    checkThatTheWholeAddress: "Check that the whole address was copied. It starts with 0x and has 42 characters. If someone sent you this link to buy a token, that token isn't listed on OKPad.",
    justLaunchedItWaitA: "Just launched it? Wait a few seconds and reload this page."
  },
  token_address_opengraphimage: {
    marketCap: "Market cap"
  },
  ArtworkField: {
    imageLink: "Image link",
    optional: "(optional)",
    tokenImageOptional: "Token image <t0>(optional)</t0>",
    imageAdded: "Image added",
    change: "Change",
    remove: "Remove",
    pngJpgWebpOrGif: "PNG, JPG, WebP or GIF. It's resized for you."
  },
  CommandJump: {
    search: "Search<t0>/</t0>",
    noMatchingTokenOrAddress: "No matching token or address.",
    close: "Close"
  },
  ConnectModal: {
    connectWallet: "Connect Wallet",
    pickTheWalletYouWant: "Pick the wallet you want to use on X Layer.",
    installed: "Installed",
    connect: "Connect {v0}",
    installRabby: "Install Rabby",
    open: "Open {v0}",
    install: "Install {v0}"
  },
  CreatorHoldings: {
    creatorAndFirstBuyers: "Creator and first buyers",
    couldnTReadThisFrom: "Couldn't read this from X Layer right now. Reload the page to try again.",
    ofSupply: "<t0>{v0} {v1}</t0> ({v2} of supply)",
    for: "<t0>{v0} {v1}</t0> ({v2}) for {v3} {v4}{v5}",
    nothing: "Nothing",
    nobody: "Nobody",
    ofSupplyBuyingThisFast: "<t0>{v0} {v1}</t0>, {v2} of supply. Buying this fast is often done by bots."
  },
  GithubStarButton: {
    star: "Star",
    github: "<t0></t0>GitHub"
  },
  HolderDividendsPanel: {
    holderFeeSharingOn: "Holder fee sharing on",
    holderDividends: "Holder Dividends",
    feeSharingIsOnFor: "Fee sharing is on for {v0}. Holders earn automatically just by holding, with no staking. Rewards are paid in rounds based on how much and how long you hold. The keeper pays dividends automatically every 15 minutes, or you can use Claim now to claim manually instead of waiting. Selling everything before a round closes forfeits that round.",
    theDividendPoolForThis: "The dividend pool for this token is not deployed yet.",
    undeliveredPayout: "Undelivered payout: {v0} {v1}",
    anAutomaticWalletPushCould: "An automatic wallet push could not be delivered. {v0} Use Claim now below to pull it directly.",
    thisWalletIsExcludedFrom: "This wallet is excluded from dividends (the token pool, protocol contracts and burn addresses do not earn).",
    claimNow: "Claim now",
    syncFees: "Sync fees",
    theKeeperPaysDividendsAutomatically: "The keeper pays dividends automatically every 15 minutes; you can also claim manually with Claim now instead of waiting. Sync fees collects LP fees into the pool."
  },
  LaunchApp: {
    profile: "Profile",
    loading: "Loading…",
    skipToThePage: "Skip to the page",
    analytics: "Analytics",
    leaderboard: "Leaderboard",
    docs: "Docs ↗",
    burn: "Burn",
    docs2: "Docs <t0>↗</t0>",
    readingLiveMarkets: "Reading live markets.",
    awaitingDeploymentCountersStayAt: "Awaiting deployment. Counters stay at 0.",
    switchBackToXLayer: "Switch back to X Layer 196.<t0>Switch to 196</t0>"
  },
  LegalPage: {
    lastUpdated: "Last updated {v0}"
  },
  NetworkTelemetry: {
    rpcUnavailable: "RPC unavailable"
  },
  NotFoundPage: {
    browseTokens: "Browse tokens",
    launchAToken: "Launch a token"
  },
  OutsideLink: {
    thisSiteIsNotRun: "This site is not run by {v0}",
    theTokenSCreatorAdded: "The token's creator added this link. It opens <t0>{v0}</t0>. Don't type your seed phrase there, and don't approve a wallet request you didn't expect.",
    stayOn: "Stay on {v0}",
    openTheSite: "Open the site"
  },
  OwnerModerationPanel: {
    noticeOnEveryPagePlain: "Notice on every page (plain text)",
    pauseLaunching: "Pause launching",
    pauseBuying: "Pause buying",
    connectedWallet: "Connected wallet: <t0>{v0}</t0>{v1}",
    connectWallet: "Connect wallet",
    loadReportsSign: "Load reports (sign)",
    emergencySwitch: "Emergency switch",
    thisChangesWhatOkpadFamily: "This changes what okpad.family offers, nothing else. The contracts on X Layer keep running, and anyone can still launch and buy through a block explorer or another app. Selling and claiming stay available here.",
    saveSign: "Save (sign)",
    pauseLaunchingAndBuyingNow: "Pause launching and buying now (sign)",
    theCurrentSettingsCouldnT: "The current settings couldn't be loaded, so Save is off. Pausing works. Reload the page to try again.",
    aPauseSetWithOkpad: "A pause set with OKPAD_SITE_CONTROL in Vercel stays on until you remove that variable there and redeploy.",
    hideATokenByAddress: "Hide a token by address",
    hide: "Hide",
    unhide: "Unhide",
    removeACommentOrAn: "Remove a comment or an uploaded image",
    removeComment: "Remove comment",
    commentIdsAreListedAt: "Comment ids are listed at /api/comments?token=0x…",
    blockImage: "Block image",
    reportedTokens: "Reported tokens",
    noReports: "No reports.",
    report: "{v0} report{v1}{v2}",
    hiddenByOwner: "Hidden by owner"
  },
  PriceChart: {
    priceChart: "Price chart",
    candles: "Candles",
    line: "Line",
    reset: "Reset",
    vol: "Vol <t0>{v0}</t0>",
    priceOkb: "Price <t0>{v0} OKB</t0>",
    priceQuote: "Price <t0>{v0} {v1}</t0>",
    loadingTheChart: "Loading the chart…",
    noRecentTrades: "No recent trades",
    theChartFillsInWhen: "The chart fills in when someone trades this token."
  },
  ReferralsPanel: {
    yourCodeAndLink: "Your code and link",
    yourReferralCode: "Your referral code",
    resetToDefault: "Reset to default",
    cancel: "Cancel",
    n324CharactersLettersNumbers: "3-24 characters: letters, numbers, hyphens (-) and underscores (_). Saved in lowercase.",
    share: "Share",
    connectYourWalletToGet: "Connect your wallet to get your referral code and link. You can pick your own code once connected.",
    invitedBySomeone: "Invited by someone?",
    enterTheReferralCodeOf: "Enter the referral code of the person who invited you, or paste their invite link. If you opened their link, it's filled in for you.",
    youWereInvitedBy: "You were invited by",
    confirmedSoItCanT: "Confirmed, so it can't be changed.",
    clear: "Clear",
    rewards: "Rewards",
    referralsAreComingSoonAnd: "Referrals are coming soon and not active yet. Nothing is paid for invites right now.",
    connectYourWalletToSee: "Connect your wallet to see your rewards.",
    yourShare: "Your share",
    peopleInvited: "People invited",
    tradersWhoJoinedWithYour: "Traders who joined with your code",
    token: "Token",
    readyToClaim: "Ready to claim",
    totalEarned: "Total earned",
    totalClaimed: "Total claimed",
    action: "Action",
    howItWorks: "How it works",
    shareYourReferralLinkOr: "Share your referral link or custom code.",
    referralsAreComingSoonAnd2: "Referrals are coming soon and not active yet, so invites do not earn anything right now.",
    selfReferralsArenTAllowed: "Self-referrals aren't allowed, and once someone joins through your link they stay linked to you."
  },
  ReportTokenButton: {
    reason: "Reason",
    detailsOptional: "Details (optional)",
    report: "Report",
    reportThisToken: "Report this token"
  },
  SiteFooter: {
    launchAndTradeTokensOn: "Launch and trade tokens on X Layer.",
    n2026OkpadOkpadNeverHolds: "© 2026 OKPad. OKPad never holds your funds or signs for you, and nothing here is financial, legal or tax advice. Anyone can launch a token, OKPad does not review them, and you can lose everything you put in."
  },
  SiteHeader: {
    docs: "Docs {v0}"
  },
  StaleTabNotice: {
    okpadWasUpdatedAfterYou: "OKPad was updated after you opened this page. Reload before you trade or launch.",
    reload: "Reload"
  },
  TokenComments: {
    commentsAmpTheses: "Comments &amp; Theses",
    eip191WalletSigned: "{v0} / {v1} · EIP-191 wallet signed",
    connectWalletToPost: "Connect wallet to post",
    loadingComments: "Loading comments...",
    noCommentsYetConnectYour: "No comments yet — connect your wallet to post the first thesis."
  },
  TokenView: {
    loadingTheTradePanel: "Loading the trade panel…",
    invalidAddress: "Invalid address",
    checkTheTokenLinkAnd: "Check the token link and try again.",
    readingToken: "Reading token.",
    unofficialToken: "Unofficial token",
    thisTokenIsAFake: "This token is a fake, unofficial token. It is not created or endorsed by OKPad, and OKPad has no official token.",
    itIsHiddenFromOkpad: "It is hidden from OKPad lists and search. Its address is <t0>{v0}</t0>.",
    holdingPaysYouTheCreator: "Holding {v0} pays you. The creator's share of trading fees goes to holders, with no staking. <t0>See payouts and claim</t0>",
    fromTheCreator: "From the creator",
    contractFacts: "Contract facts",
    noMint: "No Mint",
    noPause: "No Pause",
    launchedOnOkpad: "Launched on OKPad",
    seeTheLockContract: "See the lock contract",
    pool: "Pool <t0>{v0}</t0><t1></t1>",
    taxOnlyAppliesToTrades: "Tax only applies to trades made through OKPad. Direct Uniswap trades skip it.",
    notAReviewOfThis: "Not a review of this token.",
    backToExplore: "Back to Explore"
  },
  TradeFeedbackBanner: {
    seeTheTransaction: "See the transaction",
    getOkxWallet: "Get OKX Wallet",
    getMetamask: "Get MetaMask"
  },
  VanitySaltMiner: {
    caseSensitive: "Case-sensitive",
    customTokenAddressOptional: "Custom token address (optional)",
    stop: "Stop",
    findAddress: "Find address",
    triesSec: "{v0} tries · {v1}/sec",
    yourCustomTokenAddress: "Your custom token address",
    upToHexCharacters0: "Up to {v0} hex characters (0–9, a–f). Runs locally in your browser."
  },
  WalletControls: {
    okb: "{v0} OKB · {v1}",
    connectedAccount: "Connected account",
    okb2: "{v0} OKB",
    okxExplorer: "OKX Explorer",
    exportWallet: "Export wallet",
    switchToXLayer: "Switch to X Layer",
    useAnotherWallet: "Use another wallet",
    disconnect: "Disconnect"
  },
  analytics_AnalyticsView: {
    everythingLaunchedAndTradedOn: "Everything launched and traded on <t0>{v0}</t0> since they went live at block {v1}. Read from X Layer. OKPad's own test tokens are left out.",
    updated: "Updated {v0}",
    okpadCouldnTReadThem: "OKPad couldn't read them from X Layer just now. Your tokens and funds are not affected.",
    tryAgain: "Try again",
    theRefreshDidnTWork: "The refresh didn't work, so these are the numbers from {v0}.",
    stillCountingOfTheBlocks: "Still counting: {v0}% of the blocks are read, so the real totals can be higher.",
    tradedInTotal: "Traded in total",
    howTheFeesWork: "How the fees work",
    loadingTheNumbers: "Loading the numbers"
  },
  analytics_AssetBreakdown: {
    feesByPair: "Fees by pair",
    feesArePaidInThe: "Fees are paid in the coin a token is paired with.",
    pairedWith: "Paired with",
    feesCollected: "Fees collected",
    waitingForBuybacks: "Waiting for buybacks",
    inDollars: "In dollars"
  },
  analytics_BuybackSection: {
    buybacks: "Buybacks",
    notRunningYetOkpadHas: "Not running yet. OKPad has no official token, so there is nothing to buy back. {v0}",
    theBuybackShareOfThe: "The buyback share of the fees buys OKPad's token{v0} and sends it to an address nobody controls.",
    when: "When",
    spent: "Spent",
    burned: "Burned",
    transaction: "Transaction",
    noBuybackHasRunYet: "No buyback has run yet."
  },
  analytics_DailyChart: {
    dayByDay: "Day by day",
    daysAreInUtc: "{v0}. Days are in UTC.",
    thereIsNoDollarPrice: "There is no dollar price for these days, so there is nothing to draw. Launches still works.",
    nothingInThisPeriod: "Nothing in this period.",
    showAsATable: "Show as a table",
    day: "Day"
  },
  analytics_FeeShares: {
    whereThePoolFeeGoes: "Where the {v0} pool fee goes",
    readHowFeesWork: "Read how fees work"
  },
  burn_BurnView: {
    buybackAndBurn: "Buyback and burn",
    ofEveryTradingFeeOn: "{v0} of every trading fee on OKPad is used to automatically buy back and burn the official token, <t0></t0>. Burned tokens are destroyed, so there are fewer left.",
    theOfficialTokenIsOnce: "The official token is <t0></t0>. Once it is locked in the contract, the {v0} of trading fees saved here will automatically buy back and burn it.",
    ofEveryTradingFeeIs: "{v0} of every trading fee is set aside to automatically buy back and burn the official OKPad token.",
    theOfficialOkpadTokenIs: "The official OKPad token is not out yet. Until it is, {v0} of every trading fee is saved in the fee contract. Once it launches, that money will automatically buy back and burn the token, so there are fewer left.",
    theFeeContractCouldNot: "The fee contract could not be read right now. This page tries again every few seconds.",
    whereATradingFeeGoes: "Where a {v0}% trading fee goes",
    latestBurns: "Latest burns",
    tokensBurnedForOkb: "<t0>{v0}</t0> tokens burned for <t1>{v1} OKB</t1>",
    seeTheFeeContractOn: "See the fee contract on OKX Explorer"
  },
  earn_ClaimSummary: {
    yourEarnings: "Your earnings",
    creatorFeesReadyToClaim: "Creator fees ready to claim",
    someBalancesCouldNotBe: "Some balances could not be read, so there may be more. Try again in a moment."
  },
  earn_DividendList: {
    holderDividends: "Holder dividends{v0}",
    someTokensShareTheirTrading: "Some tokens share their trading fees with everyone who holds them. Payouts are sent to you automatically, or claim them here first.",
    youHold: "You hold {v0}",
    nothingToClaimYet: "Nothing to claim yet",
    someTokensCouldNotBe: "Some tokens could not be read, so there may be more."
  },
  earn_EarnIntro: {
    getPaidWhenYourToken: "Get paid when your token trades",
    everyTradePaysAFee: "Every trade pays a {v0}% fee, and {v1}% of it goes to the token's creator. Connect your wallet to see what is waiting for you.",
    ifYouLaunchedAToken: "If you launched a token",
    feesBuildUpInThe: "Fees build up in the pool in the coin your token is paired with. Collect them, then claim them to your wallet whenever you like.",
    ifYouHoldAToken: "If you hold a token",
    someCreatorsGiveTheirFees: "Some creators give their fees to holders. You earn just by holding, with no staking. Selling everything before a payout round ends gives up that round."
  },
  earn_EarnView: {
    newFeesWaitInEach: "New fees wait in each token's pool. Collect moves them here, then Claim sends them to your wallet."
  },
  earn_FeeTokenList: {
    yourTokens: "Your tokens{v0}",
    pair: "{v0} pair{v1}",
    paidToHolders: "Paid to holders",
    paidTo: "Paid to <t0></t0>",
    checking: "Checking…",
    couldNotBeRead: "Could not be read",
    allCollected: "All collected"
  },
  home_FeedToolbar: {
    allPairs: "All pairs"
  },
  home_HomeIntro: {
    dropItTradeIt: "Drop it. <t0>Trade it.</t0>",
    launchAndTradeTokensOn: "Launch and trade tokens on X Layer paired with OKB, stablecoins, or wrapped stocks. Liquidity locks forever, with optional holder rewards.",
    liquidity: "Liquidity",
    lpLockedForever: "LP locked forever",
    creatorsEarn: "Creators earn",
    ofFeeToCreators: "<t0>{v0}%</t0> of {v1}% fee to creators",
    holderRewards: "Holder rewards",
    optionalHolderRewards: "<t0>Optional</t0> holder rewards",
    pairs: "Pairs",
    pairs2: "<t0>{v0}</t0> pairs",
    launchFee: "Launch fee",
    okbLaunch: "<t0>{v0} OKB</t0> launch",
    launchAToken: "Launch a token →"
  },
  home_HomeView: {
    checkingWhichTokensPayHolders: "Checking which tokens pay holders…",
    tradedInTheLast24: "{v0} {v1}, {v2} traded in the last 24 hours. Anyone can launch a token here. OKPad does not review them.",
    tokensAnyoneCanLaunch: "{v0} {v1}. Anyone can launch a token here. OKPad does not review them.",
    canTReachXLayer: "Can't reach X Layer right now",
    theTokenListCouldNot: "The token list could not be loaded. Tokens and balances are not affected. This page tries again every few seconds.",
    tryAgainNow: "Try again now",
    showAllTokens: "Show all tokens"
  },
  home_LatestTrades: {
    latestTrades: "Latest trades",
    by: "by <t0></t0>"
  },
  home_TokenCard: {
    pair: "{v0} pair{v1}"
  },
  home_TokenTable: {
    price: "Price",
    n24hVolume: "24h volume",
    n24hTrades: "24h trades",
    liquidityInPool: "Liquidity in pool",
    last24h: "Last 24h",
    actions: "Actions",
    pair: "{v0} pair{v1}, <t0></t0>",
    trade: "Trade"
  },
  home_TrendingRow: {
    topMoversBy24hActivity: "Top movers <t0>by 24h activity</t0>",
    n0Pair: "#0{v0} · {v1} PAIR"
  },
  launch_LaunchSuccess: {
    isLive: "{v0} is live",
    tokenAddress: "Token address",
    openTokenPage: "Open token page",
    shareOnX: "Share on X",
    viewTransaction: "View transaction",
    launchAnotherToken: "Launch another token"
  },
  launch_LaunchWizard: {
    n1BillionSupplyLiquidityLocked: "1 billion supply, liquidity locked for good, {v0} OKB to launch.",
    weKeptYourDraftFrom: "We kept your draft from last time.<t0>Start over</t0>",
    stepOf: ", step {v0} of {v1}",
    back: "Back",
    continue: "Continue",
    aLaunchYouSentEarlier: "A launch you sent earlier hasn't been confirmed yet. <t0>View transaction</t0>{v0}",
    launchingIsPausedUntilThe: "Launching is paused until the network is ready."
  },
  launch_PairPicker: {
    noPairMatchesThatTry: "No pair matches that. Try a ticker like NVDA."
  },
  launch_StepFees: {
    addedOnTopOfThe: "Added on top of the 1% pool fee and split the same way. Fixed forever at launch. <t0>Tax only applies to trades made through OKPad. Direct Uniswap trades skip it.</t0>",
    theNameTickerOrWallet: "The name, ticker or wallet changed, so your custom address no longer applies. Find a new one if you still want it."
  },
  launch_StepMarket: {
    getsYouOfTheSupply: "Gets you {v0} of the supply. It happens inside the launch, before anyone else can buy."
  },
  launch_StepReview: {
    edit: "Edit<t0>{v0}</t0>",
    ofTheSupply: "{v0} of the supply",
    upToOkb: "up to {v0} OKB",
    okb: "{v0} OKB{v1}",
    yourWalletWillAskYou: "Your wallet will ask you to approve {v0} first, then to confirm the launch.",
    customEnding: "Custom ending",
    thisIsPermanent: "This is permanent",
    nobodyIncludingOkpadCanEdit: "Nobody, including OKPad, can edit anything above once the token is live. The supply stays at 1 billion, the liquidity can never be withdrawn, and the launch fee isn't refunded."
  },
  launch_TokenPreview: {
    preview: "Preview",
    liquidityLockedFromTheFirst: "<t0></t0>Liquidity locked from the first block"
  },
  leaderboard_LeaderboardView: {
    theBusiestTokensCreatorsAnd: "The busiest tokens, creators and traders on OKPad over the last 24 hours. A high rank means a lot of activity, not that a token is safe.",
    okpadCouldnTReadThe: "OKPad couldn't read the tokens from X Layer just now.",
    loadingTheRankings: "Loading the rankings",
    tokensAreRankedHereFrom: "Tokens are ranked here from their first trade, next to the creators who earn the most and the wallets that buy the most. Launch the first token and the top spot is yours until someone takes it.",
    howLaunchingWorks: "How launching works",
    topTokens: "Top tokens",
    showMore: "Show {v0} more",
    creatorEarnedIsAnEstimate: "Creator earned is an estimate: {v0} on the last 24 hours of volume.",
    rank: "Rank",
    creatorEarned24h: "Creator earned, 24h",
    by: "by {v0}",
    cap: "{v0} cap",
    goesToHolders: "Goes to holders",
    new: "New",
    loadingTrades: "Loading trades."
  },
  profile_CreatedTokens: {
    tokensLaunched: "Tokens launched",
    showAllTokens: "Show all {v0} tokens"
  },
  profile_FeeTokens: {
    feesEarnedByTokenLast: "Fees earned by token<t0>Last 24 hours, estimated from volume</t0>",
    paidIn: "Paid in {v0}",
    traded: "{v0} traded",
    noTrades: "No trades"
  },
  profile_Holdings: {
    holdings: "Holdings",
    checkingBalances: "Checking balances…",
    exploreTokens: "Explore tokens",
    noPriceYet: "No price yet",
    someBalancesCouldNotBe: "Some balances could not be read, so there may be more."
  },
  profile_ProfileActivity: {
    recentActivity: "Recent activity",
    launchedWith: "Launched with {v0}"
  },
  profile_ProfileEditor: {
    name: "Name",
    aboutYou: "About you",
    telegram: "Telegram",
    saveProfile: "Save profile",
    savedInThisBrowserOnly: "Saved in this browser only. Other people do not see it yet."
  },
  profile_ProfileHeader: {
    yourProfile: "Your profile{v0}",
    walletOnXLayer: "Wallet on X Layer",
    verifyOwnership: "Verify ownership"
  },
  token_PhoneBar: {
    buy: "Buy",
    sell: "Sell"
  },
  token_TokenFigures: {
    inThePool: "In the pool",
    and: "<t0>{v0}</t0> and <t1>{v1}</t1>{v2}"
  },
  token_TokenHero: {
    postOnX: "Post on X",
    createdBy: "Created by <t0></t0>",
    launched: "Launched <t0></t0>",
    pair: "{v0} pair",
    in24Hours: "in 24 hours",
    perToken: "per token"
  },
  token_TokenTrades: {
    recentTrades: "Recent trades",
    value: "Value",
    trader: "Trader",
    timeAndTransaction: "Time and transaction"
  },
  token_TopHolders: {
    topHoldersTop10Hold: "Top holders<t0>Top 10 hold {v0}%, without the pool</t0>"
  },
  token_TradeFlowBar: {
    boughtAndSold: "Bought and sold<t0>{v0}{v1}</t0>",
    bought: "Bought",
    in: "in {v0}",
    sold: "Sold"
  },
  token_TradePanel: {
    youHave: "You have {v0}",
    youGetAbout: "You get about",
    atLeast: "At least",
    priceImpact: "Price impact",
    feesIncluded: "Fees included",
    n1PoolFee: "1% pool fee{v0}",
    thisTradeIsLargeFor: "This trade is large for the pool. You lose about {v0}% against the current price. A smaller amount costs less.",
    slippage: "Slippage",
    howMuchWorseThePrice: "How much worse the price may get before the trade is cancelled.",
    customSlippagePercent: "Custom slippage percent",
    slippageMustBeBetweenAnd: "Slippage must be between {v0}% and {v1}%.",
    atYouCouldGetMuch: "At {v0}% you could get much less than shown.",
    stopWaiting: "Stop waiting"
  },
  token_TradeTab: {
    marketCapEach: "<t0>{v0}</t0> market cap, <t1>{v1}</t1> each",
    chartHoldersAndTradesFor: "Chart, holders and trades for {v0}",
    noTokenMatchesLdquoRdquo: "No token matches &ldquo;{v0}&rdquo;. Check the spelling or paste its address.",
    loadingTokens: "Loading tokens…",
    thereIsNothingToTrade: "There is nothing to trade yet",
    everyTokenLaunchedOnOkpad: "Every token launched on OKPad can be bought and sold here within seconds. No one has launched one yet, so yours would be the first on this page.",
    tokensCanTBeLoaded: "Tokens can't be loaded right now",
    xLayerIsnTAnswering: "X Layer isn't answering. This page keeps trying, or you can try again now."
  }
} as const;

type Widen<T> = T extends string ? string : { [K in keyof T]: Widen<T[K]> };
export type Messages = Widen<typeof en>;
