'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),zlib=require('node:zlib');
const {serve}=require('./serve.cjs');
const puppeteer=require('puppeteer-core');
const chrome=process.env.CHROME_PATH||[ '/usr/bin/google-chrome','/usr/bin/chromium','C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'].find(p=>fs.existsSync(p));
// Original tiny LoROM test cartridge: writes SRAM, shows red, turns green when
// A is pressed, and shows green on the next boot when the save came back.
function snesRom(){
  const rom=Buffer.alloc(0x8000,0);
  const code=[];const labels={};const fixups=[];
  const emit=(...b)=>code.push(...b);
  const label=n=>{labels[n]=0x8000+code.length};
  const rel=(op,n)=>{emit(op,0);fixups.push({at:code.length-1,label:n,rel:true})};
  const setColor=(lo,hi)=>{emit(0xA9,0x80,0x8D,0x00,0x21);emit(0xA9,0x00,0x8D,0x21,0x21);emit(0xA9,lo,0x8D,0x22,0x21);emit(0xA9,hi,0x8D,0x22,0x21);emit(0xA9,0x0F,0x8D,0x00,0x21);};
  emit(0x78); // SEI
  emit(0xAF,0x00,0x00,0x70); // LDA $700000
  emit(0xC9,0x42); // CMP #$42
  rel(0xF0,'saved'); // BEQ saved
  emit(0xA9,0x42,0x8F,0x00,0x00,0x70); // SRAM[0]=0x42
  setColor(0x1F,0x00); // red
  emit(0xA9,0x01,0x8D,0x00,0x42); // auto joypad
  label('loop');
  emit(0xAD,0x18,0x42); // LDA $4218 (JOY1L)
  emit(0x29,0x80); // AND #$80 (A)
  rel(0xF0,'loop'); // BEQ loop
  setColor(0xE0,0x03); // green
  label('forever');
  rel(0x80,'forever'); // BRA forever
  label('saved');
  setColor(0xE0,0x03); // green
  rel(0x80,'forever');
  for(const f of fixups){
    const target=labels[f.label];
    if(f.rel){const next=0x8000+f.at+1;const off=target-next;if(off<-128||off>127)throw Error('branch range');code[f.at]=off&255;}
    else{code[f.at]=target&255;code[f.at+1]=target>>8;}
  }
  rom.set(code,0);
  const title='BORED SNES TEST';rom.write(title,0x7FC0,'ascii');
  rom.fill(0x20,0x7FC0+title.length,0x7FC0+21);
  rom[0x7FD5]=0x20;rom[0x7FD6]=0x02;rom[0x7FD7]=0x05;rom[0x7FD8]=0x03;rom[0x7FD9]=0x01;
  rom[0x7FDC]=0xCB;rom[0x7FDD]=0xED;rom[0x7FDE]=0x34;rom[0x7FDF]=0x12;
  rom[0x7FFA]=0x00;rom[0x7FFB]=0x80;rom[0x7FFC]=0x00;rom[0x7FFD]=0x80;rom[0x7FFE]=0x00;rom[0x7FFF]=0x80;
  return rom;
}
function decodePng(buf){
  let pos=8,w=0,h=0,ct=0;const idat=[];
  while(pos<buf.length){
    const len=buf.readUInt32BE(pos),type=buf.toString('ascii',pos+4,pos+8),data=buf.subarray(pos+8,pos+8+len);pos+=12+len;
    if(type==='IHDR'){w=data.readUInt32BE(0);h=data.readUInt32BE(4);ct=data[9];}
    if(type==='IDAT')idat.push(data);
    if(type==='IEND')break;
  }
  const raw=zlib.inflateSync(Buffer.concat(idat)),bpp=ct===6?4:ct===2?3:1,stride=w*bpp,out=Buffer.alloc(h*stride);
  let p=0;
  for(let y=0;y<h;y++){
    const f=raw[p++];
    for(let x=0;x<stride;x++){
      const a=x>=bpp?out[y*stride+x-bpp]:0,b=y>0?out[(y-1)*stride+x]:0,c=x>=bpp&&y>0?out[(y-1)*stride+x-bpp]:0;
      let v=raw[p++];
      if(f===1)v=(v+a)&255;else if(f===2)v=(v+b)&255;else if(f===3)v=(v+((a+b)>>1))&255;
      else if(f===4){const pa=Math.abs(b-c),pb=Math.abs(a-c),pc=Math.abs(a+b-2*c);v=(v+(pa<=pb&&pa<=pc?a:pb<=pc?b:c))&255;}
      out[y*stride+x]=v;
    }
  }
  return {w,h,bpp,px:(x,y)=>[...out.subarray(y*stride+x*bpp,y*stride+x*bpp+bpp)]};
}
async function centerPixel(page){
  const el=await page.$('#lcd');
  const png=decodePng(await el.screenshot({encoding:'binary'}));
  return png.px(Math.floor(png.w/2),Math.floor(png.h/2));
}
test('Super Nintendo runs a local cartridge, takes input and restores its battery save', {timeout:90000}, async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bored-snes-'));
  const file=path.join(dir,'test.sfc');fs.writeFileSync(file,snesRom());
  const site=await serve(path.resolve(__dirname,'../src'));
  let browser;
  try{
    assert.ok(chrome,'Set CHROME_PATH to run browser verification');
    browser=await puppeteer.launch({executablePath:chrome,headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required']});
    const page=await browser.newPage();const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(site.origin+'/games/content/gameboy.html');
    await (await page.$('#file')).uploadFile(file);
    await page.waitForFunction(()=>!document.querySelector('#play').hidden&&document.querySelector('#lcd').width>0,{timeout:15000});
    assert.equal(await page.$eval('#title',e=>e.textContent),'BORED SNES TEST');
    assert.equal(await page.$eval('#lcd',e=>e.getAttribute('aria-label')),'Super Nintendo screen');
    assert.equal(await page.$eval('#gba-hint',e=>e.hidden),false);
    assert.match(await page.$eval('#gba-hint',e=>e.textContent),/C = X.*V = Y.*Q = L.*E = R/);
    assert.equal(await page.$eval('[data-key=x]',e=>e.hidden),false);
    assert.equal(await page.$eval('[data-key=y]',e=>e.hidden),false);
    // Wait for the red frame, then press A (X on the keyboard) for green.
    let pixel;
    for(let i=0;i<40;i++){pixel=await centerPixel(page);if(pixel[0]>200&&pixel[1]<50)break;await new Promise(r=>setTimeout(r,150));}
    assert.ok(pixel[0]>200&&pixel[1]<50,'red frame rendered');
    await page.keyboard.down('x');
    for(let i=0;i<40;i++){pixel=await centerPixel(page);if(pixel[1]>200&&pixel[0]<50)break;await new Promise(r=>setTimeout(r,150));}
    await page.keyboard.up('x');
    assert.ok(pixel[1]>200&&pixel[0]<50,'A button turned the screen green');
    await page.click('[data-act=pause]');
    assert.equal(await page.$eval('#paused',e=>e.hidden),false);
    await page.click('[data-act=pause]');
    assert.equal(await page.$eval('#paused',e=>e.hidden),true);
    await page.click('[data-act=mute]');
    assert.equal(await page.$eval('[data-act=mute]',e=>e.textContent),'sound off');
    await page.click('[data-act=mute]');
    assert.equal(await page.$eval('[data-act=mute]',e=>e.textContent),'sound on');
    await page.click('[data-act=eject]');
    await page.waitForSelector('[data-play]',{visible:true});
    const saved=await page.evaluate(()=>{const key=Object.keys(localStorage).find(k=>k.startsWith('gameboy.save.'));if(!key)return null;const raw=atob(JSON.parse(localStorage[key]).bytes);return {len:raw.length,first:raw.charCodeAt(0)};});
    assert.deepEqual(saved,{len:8192,first:66},'battery save mirrored locally');
    await page.reload();
    await page.waitForSelector('[data-play]',{visible:true});
    await page.click('[data-play]');
    await page.waitForFunction(()=>!document.querySelector('#play').hidden&&document.querySelector('#lcd').width>0,{timeout:15000});
    for(let i=0;i<40;i++){pixel=await centerPixel(page);if(pixel[1]>200&&pixel[0]<50)break;await new Promise(r=>setTimeout(r,150));}
    assert.ok(pixel[1]>200&&pixel[0]<50,'restored save booted straight to green');
    assert.deepEqual(errors,[]);
  }finally{if(browser)await browser.close();await site.close();fs.rmSync(dir,{recursive:true,force:true});}
});
