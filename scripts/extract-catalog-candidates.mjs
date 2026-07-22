#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import path from "node:path";

const args=process.argv.slice(2); const value=(flag)=>{const i=args.indexOf(flag);return i<0?undefined:args[i+1]};
const sourceRoot=value("--source-root"); if(sourceRoot===undefined){console.error("Usage: extract-catalog-candidates.mjs --source-root PATH [--verify CATALOG_JSON]");process.exitCode=2;} else {
  const initPath=path.join(sourceRoot,"mandelbulber2","src","initparameters.cpp");
  const enumPath=path.join(sourceRoot,"mandelbulber2","formula","definition","all_fractal_list_enums.hpp");
  const [init,enums]=await Promise.all([readFile(initPath,"utf8"),readFile(enumPath,"utf8")]);
  const compact=init.replace(/\s+/g," ");
  const specs=[
    ["image_width","800","5","65535"],["image_height","600","5","65535"],["detail_level","1.0","1e-8","1e8"],
    ["DE_factor","1.0","1e-15","1e15"],["ambient_occlusion_quality","4","1","10"],
    ["ambient_occlusion_enabled","false",null,null],["raytraced_reflections","false",null,null],["reflections_max","5","0","1000"],
    ["power","9.0",null,null],
  ];
  const registrations=specs.map(([name,expectedDefault,minimum,maximum])=>{
    const escaped=name.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
    const match=new RegExp(`addParam\\("${escaped}"\\s*,\\s*([^,\\)]+)(?:\\s*,\\s*([^,\\)]+)\\s*,\\s*([^,\\)]+))?`).exec(compact);
    return {name,found:match!==null,default:match?.[1]?.trim()??null,minimum:match?.[2]?.trim()??null,maximum:match?.[3]?.trim()??null,expected:{default:expectedDefault,minimum,maximum}};
  });
  const formulaIds=Object.fromEntries(["mandelbulb","mengerSponge","mandelbox"].map((name)=>[name,Number(new RegExp(`\\b${name}\\s*=\\s*(\\d+)`).exec(enums)?.[1]??NaN)]));
  const candidate={registrations,formulaIds};
  const verifyPath=value("--verify");
  if(verifyPath!==undefined){
    await readFile(verifyPath,"utf8");
    const invalid=registrations.filter((item)=>!item.found||item.default!==item.expected.default||(item.expected.minimum!==null&&(item.minimum!==item.expected.minimum||item.maximum!==item.expected.maximum)));
    if(invalid.length>0||formulaIds.mandelbulb!==2||formulaIds.mengerSponge!==7||formulaIds.mandelbox!==8){console.error(JSON.stringify({invalid,formulaIds},null,2));process.exitCode=1;} else console.log("Reviewed 2.34 catalog candidates match the pinned registrations.");
  } else console.log(JSON.stringify(candidate,null,2));
}