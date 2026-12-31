/**
 * Local CREATE2 salt search for DirectLaunchFactory.
 * Matches web/lib/vanity.ts and web/lib/okAddressMine.ts.
 * This module never sends transactions.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");

const RC = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];
const R=new Uint32Array(48);
RC.forEach((v,i)=>{R[2*i]=Number(v&0xffffffffn);R[2*i+1]=Number(v>>32n);});
const rot=[[0,36,3,41,18],[1,44,10,45,2],[62,6,43,15,61],[28,55,25,21,56],[27,20,39,8,14]];
const ROT=new Uint8Array(25),PI=new Uint8Array(25);
for(let x=0;x<5;x++)for(let y=0;y<5;y++){ROT[x+5*y]=rot[x][y];PI[x+5*y]=y+5*((2*x+3*y)%5);}
const s=new Uint32Array(50),b=new Uint32Array(50),c=new Uint32Array(10);
export function fallbackKeccak(data){
  s.fill(0);
  const rate=136;
  const input=Buffer.from(data.buffer,data.byteOffset,data.byteLength);
  const padded=Buffer.alloc((Math.floor(input.length/rate)+1)*rate);
  input.copy(padded);
  padded[input.length]^=1;
  padded[padded.length-1]^=128;
  for(let off=0;off<padded.length;off+=rate){
    for(let i=0;i<rate/4;i++)s[i]^=padded.readUInt32LE(off+i*4);
    for(let round=0;round<24;round++){
      for(let x=0;x<10;x++)c[x]=s[x]^s[x+10]^s[x+20]^s[x+30]^s[x+40];
      for(let x=0;x<5;x++){
        const p=2*((x+4)%5),n=2*((x+1)%5);
        const dl=c[p]^((c[n]<<1)|(c[n+1]>>>31));
        const dh=c[p+1]^((c[n+1]<<1)|(c[n]>>>31));
        for(let y=0;y<5;y++){
          const i=x+5*y,k=2*PI[i],r=ROT[i];
          let l=s[2*i]^dl,h=s[2*i+1]^dh;
          if(r>=32){const t=l;l=h;h=t;}
          const q=r&31;
          if(q){b[k]=(l<<q)|(h>>>(32-q));b[k+1]=(h<<q)|(l>>>(32-q));}
          else{b[k]=l;b[k+1]=h;}
        }
      }
      for(let y=0;y<50;y+=10){
        for(let x=0;x<10;x+=2){
          const n1=(x+2)%10,n2=(x+4)%10;
          s[y+x]=b[y+x]^((~b[y+n1])&b[y+n2]);
          s[y+x+1]=b[y+x+1]^((~b[y+n1+1])&b[y+n2+1]);
        }
      }
      s[0]^=R[round*2];s[1]^=R[round*2+1];
    }
  }
  const out=Buffer.alloc(32);
  for(let i=0;i<8;i++)out.writeUInt32LE(s[i],i*4);
  return out;
}

export const keccak256 = crypto.getHashes().includes("keccak-256")
  ? (data) => crypto.createHash("keccak-256").update(data).digest()
  : fallbackKeccak;

function hexBytes(value, bytes, label) {
  if (typeof value !== "string" || !new RegExp("^0x[0-9a-fA-F]{" + bytes * 2 + "}$").test(value)) {
    throw new Error("Invalid " + label + ": expected " + bytes + "-byte 0x-prefixed hex");
  }
  return Buffer.from(value.slice(2), "hex");
}

function word(value) {
  const out = Buffer.alloc(32);
  Buffer.from(BigInt(value).toString(16).padStart(64, "0"), "hex").copy(out);
  return out;
}

function addressWord(value, label) {
  return Buffer.concat([Buffer.alloc(12), hexBytes(value, 20, label)]);
}

function abiString(value) {
  const data = Buffer.from(value, "utf8");
  return Buffer.concat([word(data.length), data, Buffer.alloc((32 - data.length % 32) % 32)]);
}

export function readCreationCode() {
  const text = fs.readFileSync(path.join(root, "web/lib/config.ts"), "utf8");
  const match = /export const LAUNCHPAD_TOKEN_CREATION_CODE\b[^=]*=\s*"(0x(?:[0-9a-fA-F]{2})+)"/.exec(text);
  if (!match) throw new Error("LaunchpadToken creation code is missing from web/lib/config.ts");
  return Buffer.from(match[1].slice(2), "hex");
}

export function checksumAddress(address) {
  const lower = address.toLowerCase().replace(/^0x/, "");
  const hash = keccak256(Buffer.from(lower, "ascii")).toString("hex");
  let out = "0x";
  for (let i = 0; i < lower.length; i++) {
    out += parseInt(hash[i], 16) >= 8 ? lower[i].toUpperCase() : lower[i];
  }
  return out;
}

export function predictor({ creator, deployer, factory, nonce, name, symbol, creationCode = readCreationCode() }, hash = keccak256) {
  if (!/^[0-9]+$/.test(String(nonce)) || BigInt(nonce) >= (1n << 256n)) {
    throw new Error("Invalid creator nonce");
  }
  const encodedName = abiString(name);
  const encodedSymbol = abiString(symbol);
  const initCode = Buffer.concat([
    creationCode,
    word(96),
    word(96 + encodedName.length),
    addressWord(factory, "factory"),
    encodedName,
    encodedSymbol,
  ]);
  const saltInput = Buffer.concat([addressWord(creator, "creator"), Buffer.alloc(32), word(nonce)]);
  const createInput = Buffer.alloc(85);
  createInput[0] = 255;
  hexBytes(deployer, 20, "token deployer").copy(createInput, 1);
  hash(initCode).copy(createInput, 53);

  return (salt) => {
    salt.copy(saltInput, 32);
    hash(saltInput).copy(createInput, 21);
    return hash(createInput);
  };
}

export function findSalt(options, supplied = "", hash = keccak256, maxIterations = 2_000_000) {
  const predict = predictor(options, hash);
  if (supplied) {
    const digest = predict(hexBytes(supplied, 32, "LIVE_SMOKE_SALT"));
    const address = checksumAddress("0x" + digest.subarray(12).toString("hex"));
    if (!address.toLowerCase().endsWith("0c0c")) {
      throw new Error("predicted address does not end in 0C0C: expected an address ending in 0C0C, observed " + address +
        ". The salt must match the creator, token name, token symbol and current creator nonce.");
    }
    return { salt: supplied.toLowerCase(), address };
  }

  const salt = crypto.randomBytes(32);
  for (let i = 0; i < maxIterations; i++) {
    const digest = predict(salt);
    if (digest[30] === 0x0c && digest[31] === 0x0c) {
      const address = checksumAddress("0x" + digest.subarray(12).toString("hex"));
      // The smoke script has always accepted this ending regardless of checksum case.
      return { salt: "0x" + salt.toString("hex"), address };
    }
    for (let j = 31; j >= 0; j--) {
      salt[j] = (salt[j] + 1) & 255;
      if (salt[j] !== 0) break;
    }
  }
  throw new Error("No 0C0C salt found");
}

function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === "calldata" && args.length === 1) {
    const selector = keccak256(Buffer.from("getTokenInfo(address)")).subarray(0, 4);
    console.log("0x" + Buffer.concat([selector, addressWord(args[0], "token")]).toString("hex"));
    return;
  }
  if (command === "salt" && args.length === 6) {
    const [factory, creator, deployer, nonce, name, symbol] = args;
    const result = findSalt({ factory, creator, deployer, nonce, name, symbol }, process.env.LIVE_SMOKE_SALT || "");
    console.log(result.salt);
    console.log(result.address);
    return;
  }
  throw new Error("Invalid salt helper arguments");
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
