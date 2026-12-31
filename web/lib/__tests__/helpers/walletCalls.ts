/**
 * Finds code that could reach a wallet without lib/txGuard.ts. It reads the syntax tree, not the text,
 * so renaming, destructuring, computed names and Privy's hooks are caught, and comments are not.
 */
import ts from "typescript";

/** Names that ask a wallet to send or sign, in viem, Privy and wallet providers. */
const SENDS = /^(use)?(send(Raw|Unsigned|Sponsored)?Transactions?|sendCalls|sendUserOperation|sendAsync|sign(And\w+|Raw\w*|Transaction|TypedData|Message|UserOperation|Hash|(7702)?Authorization)|personalSign|deployContract|prepareTransactionRequest|writeContracts)(Sync|Async)?(_v\d)?$/i;
const RPC_SENDS = /^(eth_send|eth_sign|personal_sign|wallet_(send|grant|prepare|invoke))/i;
/** Client libraries whose bare functions take a wallet client. */
const RAW_MODULES = /^(viem\/(actions|experimental|account-abstraction|accounts|zksync|op-stack|wallet)|ethers|web3|@wagmi\/|wagmi)/;
/** lib/wallet.ts connects and switches networks. It may ask for nothing else. */
const CONNECT_METHODS = new Set(["eth_chainId", "eth_accounts", "eth_requestAccounts", "wallet_switchEthereumChain", "wallet_addEthereumChain"]);

const inside = (file: string, path: string) => file.replaceAll("\\", "/").endsWith(path);

export function findWalletCalls(source: string, file: string): { guarded: number; problems: string[] } {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const problems: string[] = [];
  let guarded = 0;
  let guardImported = false;
  const isGuard = inside(file, "lib/txGuard.ts");
  const isWallet = inside(file, "lib/wallet.ts");
  const say = (node: ts.Node, what: string) => problems.push(`${file}:${tree.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${what}`);

  /** The one allowed form: guarded({ walletClient, account, ... }, intent).writeContract({ ... }) */
  const isGuardedWrite = (node: ts.PropertyAccessExpression): boolean => {
    const made = node.expression;
    if (!ts.isCallExpression(node.parent) || node.parent.expression !== node) return false;
    if (!ts.isCallExpression(made) || !ts.isIdentifier(made.expression) || made.expression.text !== "guarded") return false;
    const options = made.arguments[0];
    if (!options || !ts.isObjectLiteralExpression(options)) return false;
    // Spreads and the two test-only options could switch checks off.
    return options.properties.every((row) => !ts.isSpreadAssignment(row) && row.name !== undefined && ts.isIdentifier(row.name) && !["client", "pins"].includes(row.name.text));
  };

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const from = node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier) ? node.moduleSpecifier.text : "";
      if (RAW_MODULES.test(from)) say(node, `imports ${from}`);
      if (/(^|\/)txGuard(\.ts)?$/.test(from) && ts.isImportDeclaration(node)) {
        const named = node.importClause?.namedBindings;
        if (named && ts.isNamedImports(named)) guardImported ||= named.elements.some((row) => row.name.text === "guarded" && !row.propertyName);
      }
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const from = node.arguments[0];
      if (!from || !ts.isStringLiteralLike(from) || RAW_MODULES.test(from.text)) say(node, "dynamic import of an unknown or wallet module");
    }
    if (isGuard) {
      // The guard itself: the wallet is opened in one place, and signs text in one place.
      ts.forEachChild(node, visit);
      return;
    }
    if (ts.isIdentifier(node)) {
      const name = node.text;
      if (SENDS.test(name)) say(node, name);
      else if (name === "writeContract") {
        if (ts.isPropertyAccessExpression(node.parent) && node.parent.name === node && isGuardedWrite(node.parent)) guarded += 1;
        else say(node, "writeContract outside guarded({ ... }, intent)");
      } else if (name === "guarded" && ts.isVariableDeclaration(node.parent)) say(node, "another function called guarded");
      else if (name === "request") {
        const parent = node.parent;
        const read = ts.isPropertyAccessExpression(parent) && parent.name === node;
        const pulled = ts.isBindingElement(parent) && (parent.propertyName ?? parent.name) === node && ts.isObjectBindingPattern(parent.parent);
        // A class may have a method of its own called request. The server's metrics reader does.
        const own = read && parent.expression.kind === ts.SyntaxKind.ThisKeyword;
        if ((read && !own) || pulled) {
          const call = parent.parent;
          const ask = isWallet && read && ts.isCallExpression(call) && call.expression === parent ? call.arguments[0] : undefined;
          const method = ask && ts.isObjectLiteralExpression(ask) ? ask.properties.find((row) => row.name?.getText() === "method") : undefined;
          const value = method && ts.isPropertyAssignment(method) && ts.isStringLiteral(method.initializer) ? method.initializer.text : "";
          if (!CONNECT_METHODS.has(value)) {
            // wallet.ts may wrap request to notice a picked wallet. Any other raw call is still refused.
            const wrap = isWallet && read && (ts.isPropertyAccessExpression(parent.parent) || ts.isBinaryExpression(parent.parent));
            if (!wrap) say(node, "raw wallet request");
          }
        }
      }
    }
    if (ts.isStringLiteralLike(node) && (RPC_SENDS.test(node.text) || SENDS.test(node.text) || node.text === "writeContract")) say(node, JSON.stringify(node.text));
    if (ts.isElementAccessExpression(node)) {
      const key = node.argumentExpression;
      if (ts.isStringLiteralLike(key) ? key.text === "request" : !ts.isNumericLiteral(key) && /(wallet|provider|ethereum|client|window|globalThis|self)[?!)]*$/i.test(node.expression.getText())) say(node, "computed access on a wallet");
    }
    if (ts.isPropertyAccessExpression(node) && !isWallet && ["ethereum", "okxwallet"].includes(node.name.text)) say(node, `window.${node.name.text} outside lib/wallet.ts`);
    if (ts.isIdentifier(node) && node.text === "maxUint256") say(node, "maxUint256");
    ts.forEachChild(node, visit);
  };
  visit(tree);
  if (guarded > 0 && !guardImported) problems.push(`${file} uses a guarded that is not the one from txGuard`);
  return { guarded, problems };
}
