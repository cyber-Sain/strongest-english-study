import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

// Both the static client and Next's BUILD_ID receive the same fingerprint.
// An application release and a change to a lesson screen are independent.
function sourceVersion(){
  const root=fileURLToPath(new URL(".",import.meta.url));
  const hash=createHash("sha256");
  function add(name){
    hash.update(name).update("\0").update(readFileSync(join(root,name))).update("\0");
  }
  function walk(dir){
    for(const f of readdirSync(join(root,dir),{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name,"en"))){
      if(f.isDirectory())walk(dir+"/"+f.name);
      else if(f.isFile())add(dir+"/"+f.name);
    }
  }
  walk("src");walk("public");
  ["package-lock.json","next.config.mjs","tailwind.config.ts","postcss.config.mjs"].forEach(add);
  return hash.digest("hex").slice(0,24);
}
const studyBuild=sourceVersion();

/** @type {import('next').NextConfig} */
const nextConfig = {
  generateBuildId:async()=>studyBuild,
  env:{NEXT_PUBLIC_SAIN_BUILD:studyBuild},
  devIndicators: false,
  experimental: {
    proxyTimeout: 120000,
  },

};

export default nextConfig;
