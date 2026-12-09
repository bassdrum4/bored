'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {serve}=require('./serve.cjs');
const puppeteer=require('puppeteer-core');
const chrome=process.env.CHROME_PATH||[ '/usr/bin/google-chrome','/usr/bin/chromium','C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'].find(p=>fs.existsSync(p));
// Original tiny test cartridge: set mode 3, color a pixel red until A saves a
// byte to SRAM, then display green. No copyrighted ROM or BIOS is required.
function gbaRom(){
  const rom=Buffer.alloc(65536);
  rom.writeUInt32LE(0xea00002e,0);
  rom.write('BORED TEST',0xa0);rom.write('BRT1',0xac);rom.write('00',0xb0);rom[0xb2]=0x96;
  let check=0;for(let i=0xa0;i<=0xbc;i++)check=(check-rom[i])&255;
  rom[0xbd]=(check-0x19)&255;
  rom.write('SRAM_V113',0x200);
  const words=[
    0xe59f003c,0xe59f103c,0xe1c010b0,0xe59f2038,0xe59f3038,0xe59f4038,
    0xe5d35000,0xe3550042,0xe3a0601f,0x03a06ff8,0xe1c260b0,
    0xe1d450b0,0xe3150001,0x03a05042,0x05c35000,0xeafffff5,
    0,0x04000000,0x00000403,0x06000000,0x0e000000,0x04000130
  ];
  // LDR r0 literal: C0+8+0x3c=0x104 (word 17).
  words.forEach((w,i)=>rom.writeUInt32LE(w>>>0,0xc0+i*4));
  return rom;
}
function gbRom(){
  const rom=Buffer.alloc(32768);rom.set([0xc3,0x50,0x01],0x100);rom.write('BORED GB',0x134);rom[0x147]=3;rom[0x148]=0;rom[0x149]=2;
  let sum=0;for(let i=0x134;i<=0x14c;i++)sum=(sum-rom[i]-1)&255;rom[0x14d]=sum;
  rom.set([0x3e,0x0a,0xea,0x00,0x00,0x3e,0x42,0xea,0x00,0xa0,0x18,0xfe],0x150);return rom;
}
test('Game Boy Advance runs a local cartridge and restores its battery save', {timeout:60000}, async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bored-gba-'));
  const file=path.join(dir,'test.gba');fs.writeFileSync(file,gbaRom());
  const gbfile=path.join(dir,'test.gb');fs.writeFileSync(gbfile,gbRom());
  const site=await serve(path.resolve(__dirname,'../src'));
  let browser;
  try{
    assert.ok(chrome,'Set CHROME_PATH to run browser verification');
    browser=await puppeteer.launch({executablePath:chrome,headless:true,args:['--no-sandbox','--autoplay-policy=no-user-gesture-required']});
    const page=await browser.newPage();const errors=[];
    page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')console.log(m.text())});
    await page.goto(site.origin+'/games/content/gameboy.html');
    await (await page.$('#file')).uploadFile(file);
    await page.waitForFunction(()=>!document.querySelector('#play').hidden&&document.querySelector('#lcd').width===240,{timeout:10000});
    await page.waitForFunction(()=>{const d=document.querySelector('#lcd').getContext('2d').getImageData(0,0,1,1).data;return d[0]>150&&d[1]<80},{timeout:15000});
    assert.equal(await page.$eval('#gba-hint',e=>e.hidden),false);
    await page.keyboard.down('x');await new Promise(r=>setTimeout(r,400));await page.keyboard.up('x');
    await page.waitForFunction(()=>{const d=document.querySelector('#lcd').getContext('2d').getImageData(0,0,1,1).data;return d[1]>150&&d[0]<80},{timeout:10000});
    await page.click('[data-act=eject]');
    assert.equal(await page.evaluate(()=>{const key=Object.keys(localStorage).find(k=>k.startsWith('gameboy.save.'));if(!key)return null;const raw=atob(JSON.parse(localStorage[key]).bytes);return raw.charCodeAt(5);}),66,'battery mirror contains the saved byte');
    await page.waitForSelector('[data-play]',{visible:true});
    await page.reload();await page.waitForSelector('[data-play]',{visible:true});await page.click('[data-play]');
    await page.waitForFunction(()=>{const d=document.querySelector('#lcd').getContext('2d').getImageData(0,0,1,1).data;return d[1]>150&&d[0]<80},{timeout:15000});
    await page.click('[data-act=eject]');
    await (await page.$('#file')).uploadFile(gbfile);
    await page.waitForFunction(()=>!document.querySelector('#play').hidden&&document.querySelector('#lcd').width===160&&document.querySelector('#gba-hint').hidden,{timeout:10000});
    await page.waitForFunction(()=>document.querySelector('#battery').textContent==='battery: saved',{timeout:10000});
    await page.click('[data-act=eject]');
    const legacy=await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('gameboy.save.')).map(k=>atob(JSON.parse(localStorage[k]).bytes)).find(v=>v.length===8192));
    assert.equal(legacy?.charCodeAt(0),66,'legacy GB saves remain raw battery RAM');
    // Exercise the pinned hardware-type restoration with the actual WASM,
    // especially 128 KiB Flash (the save hardware used by many GBA RPGs).
    const source=fs.readFileSync(path.join(__dirname,'../src/games/content/gameboy.html'),'utf8');
    const helpers=source.slice(source.indexOf('  const GBA_STATE_SIZE='),source.indexOf('  class GbaMachine'));
    const restored=await page.evaluate(async({rom,helpers})=>{
      const restore=new Function(helpers+';return restoreGbaSave')();
      const m=await window.createMgbaModule({locateFile:name=>new URL('../emu/mgba/'+name,document.baseURI).href});m._mgbawasm_init();
      const results=[];
      for(const [type,size] of [[2,65536],[3,131072],[4,8192],[5,512],[6,65536]]){
        const rp=m._malloc(rom.length);m.HEAPU8.set(rom,rp);if(!m._mgbawasm_load(rp,rom.length,0,0,0,0,1))throw Error('ROM failed');m._free(rp);
        const bytes=new Uint8Array(size+5);bytes.set([66,71,65,49,type]);bytes.fill(0x5a,5);bytes[size+4]=0xc7;
        restore(m,bytes);const n=m._mgbawasm_sram_save(),ptr=m._mgbawasm_sram_ptr();results.push([type,n,m.HEAPU8[ptr],m.HEAPU8[ptr+n-1]]);m._mgbawasm_unload();
      }return results;
    },{rom:[...gbaRom()],helpers});
    assert.deepEqual(restored,[[2,65536,90,199],[3,131072,90,199],[4,8192,90,199],[5,512,90,199],[6,65536,90,199]]);
    assert.deepEqual(errors,[]);
  }finally{if(browser)await browser.close();await site.close();fs.rmSync(dir,{recursive:true,force:true});}
});
