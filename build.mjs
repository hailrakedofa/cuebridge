import {readFile, mkdir, writeFile} from 'node:fs/promises';
const read = file => readFile(new URL(file, import.meta.url), 'utf8');
const [html,css,engine,app] = await Promise.all(['./src/index.html','./src/style.css','./src/engine.cjs','./src/app.js'].map(read));
const insert = {'CSS':css,'ENGINE':engine,'APP':app};
const out = html.replace(/\/\*__(CSS|ENGINE|APP)__\*\//g, (_, name) => insert[name].trim());
await mkdir(new URL('./dist',import.meta.url),{recursive:true});
await writeFile(new URL('./dist/Cuebridge.html',import.meta.url),out);
