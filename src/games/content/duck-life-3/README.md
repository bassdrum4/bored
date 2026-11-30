# Duck Life 3: Evolution SWF

This folder holds only Duck Life 3's original SWF (`game.swf`). The Duck Life
launcher lives in `../duck-life/` and loads this file at its original address on
purpose: Ruffle keys Flash saves by the SWF's URL, so moving it would reset the
progress of anyone who played Duck Life 3 before the launcher existed.

Hosting permission and source details are in `../duck-life/README.md`.

## Local patch

`game.swf` is that Kongregate build with one ActionScript tag edited (see below).
The other four Duck Life SWFs are untouched originals.

Frame 3 is where the SWF reads `SharedObject.getLocal("mydata")`. Its script
ended with two Kongregate stat calls, and Ruffle has no `_global.kongregate`, so
`kongregate.stats.submit(...)` throws. In AVM1 an error ends the rest of that
frame's script, which meant `stop()` never ran: the timeline kept playing past
the title and the sponsor splash into the intro and the egg picker. Anyone whose
save met the submit condition (six or more races won, or an evolved duck) lost
their place on every launch, so the save looked fine while the game restarted.

The edited frame 3 now guards those submits and resumes a saved duck:

```actionscript
if(kongregate != undefined)
{
   if(race > 5 or flyf > 0 or athf > 0 or swif > 0 or strf > 0)
   {
      kongregate.stats.submit("FirstEvolution",1);
   }
   if(flyf > 0 or athf > 0 or swif > 0 or strf > 0)
   {
      kongregate.stats.submit("GameComplete",1);
   }
}
playsounds = true;
if(game.data.dt != undefined and game.data.clilvl != undefined)
{
   gotoAndStop(8);
}
else
{
   stop();
}
```

Frame 8 is the league selection screen, so a returning player lands on the
league map with their unlocked leagues instead of the intro. A save without a
duck in it (`dt`/`clilvl` absent) still goes through the intro and the egg
picker; buying a new duck later in the game is unaffected, because that path
enters frame 5 from the town rather than through frame 3.

Rebuild after an edit with [JPEXS Free Flash Decompiler](https://github.com/jindrapetrik/jpexs-decompiler)
(`-export script` writes the tags to `scripts/frame_3/DoAction.as`, then
`-importScript in.swf out.swf scripts/` recompiles only the tags present in that
folder). No art, audio, credits or sponsor links are changed.
