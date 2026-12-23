# Statue Defense: IU Arena demo video and storyboard

The game has a recording mode built into the real engine (`arena/game.js`, scene list in `tools/arena-src/postlude.js`). It turns on only when `globalThis.IUArenaRecording === true` is set before the game starts. Normal play never shows any recording controls.

In recording mode:
- A scripted bot presses the same keys and mouse buttons a player would.
- Randomness is seeded for each scene, so every recording is identical.
- Time moves only when a frame is drawn: 2 game ticks per frame at 30 fps.
- Nothing is saved, no rewards are given and no sounds play. The music and sound effects are added in the edit.

**Trailer format:** 28 s, 16:9, 1280×720, 30 fps, MP4 H.264 with stereo AAC sound, at most 40 MiB.
**Music:** 120 BPM. One beat lasts 0.5 s, so 4 beats take 2 s.

## Shot list

| # | Seconds | Act | Visible goal | Player action | Result | Camera | Musical accent |
|---|---------|-----|--------------|---------------|--------|--------|----------------|
| 1 | 0.0–2.0 | 0 | Wave 20: a boss and a crowd of zombies and skeletons close in on the statue | The hero fires the Doom Cannon (Mythic crate weapon) into the crowd | Shells explode, enemies fall and coins pop up | Whole arena, fixed, no zoom | Taiko and low brass hit at 0.0 s and 1.0 s (`hit`) |
| 2 | 2.0–6.0 | 0 | The rule: zombies walk toward the statue from all sides. Caption: **PROTECT THE STATUE** | The hero runs to each zombie and swings the sword | Zombies are knocked back and defeated before they reach the statue | Whole arena, fixed | Sword accents at 3.0 s and 4.0 s (`blade`), hit at 5.0 s |
| 3 | 6.0–10.0 | 1 | Wave 6: skeletons shoot from range | The hero strafes left and right shooting the bow, then switches to the crossbow | Arrows cross the field and skeletons go down | Whole arena, fixed | Whoosh at 6.0 s and 7.0 s (`pass`), weapon switch at 8.0 s (`switch`), pass at 9.0 s |
| 4 | 10.0–14.0 | 1 | Wave 12: wraiths approach. Build a defense | Three stone walls are placed, then two rapid turrets and a sniper turret | The turrets start firing on their own | Whole arena, fixed | Three stone thuds at 10.0, 10.5 and 11.0 s (`block`), three rising hits at 12.0, 12.5 and 13.0 s (`lift`) |
| 5 | 14.0–18.0 | 2 | Wave 18: goblins and wraiths flood in | The hero uses the Storm Staff | Lightning chains through the crowd | Whole arena, fixed | Electric zaps at 14.0, 15.5 and 17.0 s (`ring`) |
| 6 | 18.0–22.0 | 2 | Wave 26: orcs and dark mages hit the statue and its health bar drops | The hero throws fireballs, then drinks a Boost Elixir | Explosions in the pack, and a gold "BOOST!" flash | Whole arena, fixed | Hit at 18.0 s, block at 19.0 s, hit at 20.0 s, boost at 21.0 s |
| 7 | 22.0–26.0 | 3 | Wave 40: two bosses and vampires march in | The hero locks into Turret Mode with the Abyssal Storm. A rocket turret and a laser turret help out | Chain lightning and rockets hit the bosses | Whole arena, fixed | Rising hit at 22.0 s (`lift`), hits at 23.0 and 24.0 s, slash at 25.0 s (`blade`) |
| 8 | 26.0–28.0 | 3 | The last boss of wave 40 | The hero fires the Doom Cannon | The boss falls. Caption: **WAVE 40 COMPLETE!** | Whole arena, fixed | Big hit at 26.0 s, final chord at 27.0 s (`finish`) |

The camera shows the middle 1280×720 of the 1280×960 game field, so the four enemy portals and the statue are always in the same place. There is no zoom or shake. Every cut falls on a downbeat.

## Render it on your own computer

1. Install Node.js. Then, in the `tools/` folder, run `npm install` once.
2. From the repository folder, run:
   ```
   node tools/build-arena.mjs
   node tools/test-arena.mjs
   node tools/render-demo.mjs
   ```
   This writes 840 frames to `tools/out/frames/` and the beat-by-beat cue sheet to `tools/out/cue-sheet.txt`.
3. Make a silent video with ffmpeg:
   ```
   ffmpeg -framerate 30 -i tools/out/frames/%05d.png -c:v libx264 -pix_fmt yuv420p -crf 18 tools/out/demo-silent.mp4
   ```
4. In your video editor, add your music and the game's sound effects on the cue times. Export as MP4 (H.264 video, stereo AAC audio, 30 fps, 1280×720). Keep the file under 40 MiB.

Videos, frames and test recordings stay in `tools/out/`, which is not committed to Git.

## Video editing prompt (copy this)

> Edit a 28-second 16:9 game trailer at 1280×720, 30 fps, from the attached image sequence `tools/out/frames/00000.png` to `00839.png`. These are real gameplay frames of "Statue Defense", a top-down wave-defense game where the player protects a golden statue in the middle of the arena. Do not add any shots, effects or features that are not in the frames.
> Keep the 8 shots exactly as rendered and cut only on these frame numbers: 0, 60, 180, 300, 420, 540, 660, 780 (end at 839). Each is a hard cut on a downbeat of a 120 BPM track.
> The camera is a fixed top-down view of the whole arena in every shot. Do not add zoom, pan, shake or speed ramps. The captions "PROTECT THE STATUE" (frames 60–179) and "WAVE 40 COMPLETE!" (end of the last shot) are already in the frames, so do not add other text.
> Use the cue sheet `tools/out/cue-sheet.txt` to place sound effects. Put sword swings on `blade`, arrows on `pass`, impacts on `hit`, stone thuds on `block`, rising whooshes on `lift`, electric zaps on `ring`, a power-up chime on `boost` and the final chord on `finish`. Keep the music about 6 dB under the effects.
> No flashing (at most 3 bright flashes per second), no ads, no chat, no names, no contact details, no faces. Export MP4 H.264 with stereo AAC sound, under 40 MiB.

## Music prompt (copy this, original instrumental)

> Compose an original 28-second instrumental for a fantasy wave-defense game trailer at exactly 120 BPM in D minor, 4/4, with no vocals or lyrics. Bars are 2 seconds long.
> 0–2 s: open hard on beat 1 with a taiko hit and a low brass stab, then a second hit on beat 3.
> 2–6 s: a driving pizzicato and staccato string pattern lays out the rule. Leave room for sword swings on beats 3 and 5.
> 6–14 s: add snare, a light electric guitar chug and rising toms. Make the phrase change at 10 s, where three short percussive thuds lead into three rising swells.
> 14–22 s: the tension builds with full drums, low brass, an arpeggiated synth for the lightning section and a cymbal swell into 22 s.
> 22–26 s: the boss section has a big choir "ah" pad and horns. It is the loudest part of the track.
> 26–28 s: one huge drum hit at 26 s, then a held major chord (D major) at 27 s that rings out to silence by 28 s.
> Avoid short repeated loops. Keep the mix clear in the 1–4 kHz range for game sounds. The track must be fully original and licensed for use in a game trailer.

## Making your own video: on camera or faceless

You can record any video yourself and talk about your game: a trailer, tips, how you made it, or a walkthrough. Videos with narration or captions can be up to 3 minutes long.
- **Faceless:** show only gameplay, with captions instead of your face or voice. This is the easiest choice.
- **On camera or narrated:** if you appear in the video or narrate it, IU asks a parent for permission through the parent account after review. The parent can approve just this recording, or 12 months of your videos in IU Arena. No other people may appear in the video.
- Never use an AI-made face or voice of a child. Do not show your name, school, address, email, chats or other personal details.
- Only use music you made yourself or have a licence for.

Nothing here publishes or uploads a video automatically, and no paid generation tools are used.
