export const launchFaq = [
  {
    id: "launch",
    en: {
      question: "How do I launch a token?",
      answer: "Connect your wallet on X Layer, open Launch, enter the token details and choose a pair. Review the fee and confirm in your wallet.",
    },
    zh: {
      question: "如何发行代币？",
      answer: "在 X Layer 上连接钱包，打开发行页面，填写代币信息并选择交易对。检查费用后在钱包中确认。",
    },
  },
  {
    id: "buy",
    en: {
      question: "How do I buy?",
      answer: "Open a token, choose Trade and Buy, enter the amount and review the estimate. Connect your wallet and confirm the transaction.",
    },
    zh: {
      question: "如何买入？",
      answer: "打开代币页面，选择交易和买入，输入数量并检查估算结果。连接钱包并确认交易。",
    },
  },
  {
    id: "sell",
    en: {
      question: "How do I sell?",
      answer: "Choose Sell in Trade, enter the token amount and review the minimum you will receive. Your wallet may ask for an approval before the sale.",
    },
    zh: {
      question: "如何卖出？",
      answer: "在交易中选择卖出，输入代币数量并检查最低到账数量。钱包可能会先要求批准代币使用额度。",
    },
  },
  {
    id: "claim",
    en: {
      question: "How do I claim earnings?",
      answer: "Connect the wallet that earned the fees or holder rewards, open Earn and review the available amount. Use Claim and confirm if a transaction is required.",
    },
    zh: {
      question: "如何领取收益？",
      answer: "连接获得手续费或持有人奖励的钱包，打开收益页面并查看可领取金额。点击领取，如需交易请在钱包中确认。",
    },
  },
  {
    id: "fees",
    en: {
      question: "Where does the 1% trading fee go?",
      answer: "Of the 1% pool fee, 70% goes to the creator or to holders when holder rewards are enabled, 20% goes to the buyback and burn reserve, and 10% goes to the OKPad treasury. Launch fees and any optional token tax are separate.",
    },
    zh: {
      question: "1% 的交易手续费如何分配？",
      answer: "在 1% 的池手续费中，70% 分给创建者，或在启用持有人奖励时分给持有人，20% 进入回购和销毁储备，10% 进入 OKPad 国库。发行费和可选代币税另计。",
    },
  },
  {
    id: "liquidity",
    en: {
      question: "How is liquidity locked?",
      answer: "The initial liquidity position is held by the locker contract. Its liquidity cannot be withdrawn through the locker. Trading fees can still be collected and split.",
    },
    zh: {
      question: "流动性如何锁定？",
      answer: "初始流动性仓位由锁仓合约持有，无法通过该合约提取流动性。交易手续费仍可收取和分配。",
    },
  },
] as const;
