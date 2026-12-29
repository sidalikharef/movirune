// Guard the recurring RN "Text strings must be rendered within a <Text>"
// warning. Type-check JSX children of native View-like parents and reject
// raw string/number result types, including the empty-string && expression.
import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import path from "node:path";
test("native JSX doesn't return raw text outside a Text component",()=>{
 const base=path.resolve(import.meta.dirname,"..");
 const config=ts.readConfigFile(path.join(base,"tsconfig.json"),ts.sys.readFile);
 const parsed=ts.parseJsonConfigFileContent(config.config,ts.sys,base);
 const program=ts.createProgram({rootNames:parsed.fileNames,options:parsed.options});
 const checker=program.getTypeChecker();
 const issues=[];
 const rawType=t=>t.isUnion()?t.types.some(rawType):Boolean(t.flags&(ts.TypeFlags.StringLike|ts.TypeFlags.NumberLike));
 for(const source of program.getSourceFiles()){
   if(source.isDeclarationFile||!source.fileName.startsWith(base)||source.fileName.includes("/node_modules/")||!source.fileName.endsWith(".tsx"))continue;
   const visit=node=>{
     if(ts.isJsxElement(node)&&node.openingElement.tagName.getText(source)!=="Text"){
       for(const child of node.children){
         const rawLiteral=ts.isJsxText(child)&&(child.getFullText(source).trim()!==""||(!/[\r\n]/.test(child.getFullText(source))&&child.getFullText(source).length>0));
         const rawExpression=ts.isJsxExpression(child)&&child.expression&&rawType(checker.getTypeAtLocation(child.expression));
         if(rawLiteral||rawExpression){const loc=source.getLineAndCharacterOfPosition(child.getStart(source));issues.push(path.basename(source.fileName)+":"+(loc.line+1)+": "+child.getText(source).slice(0,90));}
       }
     }
     ts.forEachChild(node,visit);
   };visit(source);
 }
 assert.deepEqual(issues,[]);
});
