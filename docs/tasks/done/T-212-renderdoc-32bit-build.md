# T-212: A 32-bit RenderDoc build that captures the original's GL through zink

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when a 32-bit RenderDoc built from source at the host's version (v1.46, commit
  `e4bd23b671d3d5a747ff5221dbe08a63eb6ca200`, `renderdoccmd --version`) loads into T-210's 32-bit legacy-GL test
  program (`work/t-210/rehearsal/gltest/`) running under the same umu container through Mesa's zink on the owner's
  live display, and writes a single-frame `.rdc` that the host's 64-bit `qrenderdoc` / `renderdoccmd` opens, with the
  frame's draws, the final framebuffer and the textures bound. No sudo, nothing installed system-wide, no game launch.
- **Attempts:** 1/3
- **Depends on:** T-210 (gltest, the zink dry run: zink renders on the live display, RenderDoc's 64-bit layer does not
  load into the 32-bit process)

## Objective

A RenderDoc that can capture single frames of the 32-bit original, like the WoW references in
`vendor/render-captures/`, to sit beside T-211's apitrace snapshots.

## Done when

- [x] 32-bit `librenderdoc.so` (and what the capture needs: the Vulkan layer manifest, `renderdoccmd` if it builds) built
      under `binaries/renderdoc-1.46-i386/`, with the build recipe in `work/t-212/build.md` (cmake options, sources, hashes)
- [x] The layer enabled only through the launch's environment (`VK_ADD_LAYER_PATH` or `VK_LAYER_PATH` plus
      `ENABLE_VULKAN_RENDERDOC_CAPTURE=1`), never a user- or system-wide manifest
- [x] gltest under umu + zink (`__GLX_VENDOR_LIBRARY_NAME=mesa MESA_LOADER_DRIVER_OVERRIDE=zink`) on DISPLAY=:0 writes an
      `.rdc` of one frame; the host's `renderdoccmd` or `qrenderdoc` (python) opens it and lists the draws and the frame
- [x] Notes on what a game capture would need (trigger from gdb or the in-app API, the frame to pick), for a later
      owner-approved launch

## Notes / evidence

- **Owner (2026-11-10):** "Try a 32bit build of renderdoc too." The owner is remote: no sudo.
- **Host (checked 2026-11-10):** 32-bit `libX11`, `libX11-xcb`, `libxcb`, `libvulkan.so.1`, `libGL.so.1` and
  `libstdc++` in `/usr/lib32`; `gcc -m32` links; `cmake` and `ninja` present. 64-bit RenderDoc 1.46 at `/usr/bin`, its
  layer manifest at `/etc/vulkan/implicit_layer.d/renderdoc_capture.json`.
- **T-210 rehearsal:** zink gives no GL on Xvfb (no DRI3) but renders on the live display (`zink Vulkan 1.4(NVIDIA
GeForce RTX 3070)`); the 64-bit loader inserts `VK_LAYER_RENDERDOC_Capture`, the 32-bit one does not.
- Built binaries go in `binaries/` (INV-STRUCTURE-004, git-ignored). The source is a public repository; send nothing
  about the user or project when fetching it.

- **Attempt 1 result (2026-11-10):** `work/t-212/rdc/gltest_frame.rdc` (157330 bytes, RenderDoc frame 312) from
  `work/t-212/run2.py`. Launch environment, process-local only: `DISPLAY=:0 __GLX_VENDOR_LIBRARY_NAME=mesa
MESA_LOADER_DRIVER_OVERRIDE=zink ENABLE_VULKAN_RENDERDOC_CAPTURE=1`, both `VK_ADD_IMPLICIT_LAYER_PATH` and
  `VK_ADD_LAYER_PATH` set to `binaries/renderdoc-1.46-i386/layer`, `PRESSURE_VESSEL_FILESYSTEMS_RO=binaries/renderdoc-1.46-i386`
  and `RENDERDOC_CAPFILE=work/t-212/rdc/gltest`, with the same prefix
  (`work/t-054/proton-prefix`), GE-Proton10-34 and umu container (sniper) as T-210. The run is wrapped in `flock work/.proton.lock`.
  - Load: the loader logs `Insert instance layer "VK_LAYER_RENDERDOC_Capture" (.../renderdoc-1.46-i386/lib/librenderdoc.so)`
    (`run/umu.log`:854) and `Inserted device layer` (:969). The i386 library is mapped into the `gltest60.exe` process
    (`run/maps.txt`). `run/gltest.txt` reads `GL_RENDERER zink Vulkan 1.4(NVIDIA GeForce RTX 3070 (NVIDIA_PROPRIETARY))`, 3665 frames.
  - Trigger: the host `tool/rdtool trigger` found the target `wine_preloader` (gltest's PID, API `Vulkan`) on port 38922,
    sent `TriggerCapture(1)` and copied capture 0, frame 312 (`run/trigger.out`). The 64-bit wine helpers
    (`explorer.exe /desktop`, `xalia.exe`) load the host's 64-bit layer and hold ports 38920 and 38921, so pick the
    target by command line.
  - Opened by the host's 64-bit tools. `renderdoccmd convert -c xml` gives `inspect/gltest_frame.xml`: 2 `vkCmdDraw`, 2
    `vkCmdBeginRendering`, 1 `vkQueuePresentKHR`. `renderdoccmd thumb` gives `inspect/gltest_thumb.png`.
    `tool/rdtool inspect` replays the capture with the host `/usr/lib/librenderdoc.so` and writes `inspect/listing.txt`:
    15 actions and 2 draws. Draw `[71]` is gltest's quad: 4 vertices, reads the 2x2 RGBA8 texture `279`, writes the
    1024x768 colour attachment `266`. Draw `[95]` is zink's blit of `266` to `Swapchain Image 363`, which is presented at `[107]`.
    The frame PNG is `inspect/gltest_final.png`, the per-draw textures and targets are `inspect/gltest_e*_{tex,rt}_*.png`.
  - Cross-check: every pixel of the frame is `(0, 55, 255)`, gltest's `glColor3f(0, frames % 256 / 255, 1)` times its white
    texture (`gltest60.c`:45). 55 = 311 mod 256, so RenderDoc frame 312 is gltest's frame index 311 (0-based), the
    frame after the present at which the trigger was taken (`vk_core.cpp`:3584-3593).
  - The capture is of zink's Vulkan, not of the game's GL. Draws are zink's `vkCmdDraw`, shaders are zink-generated
    SPIR-V for the fixed-function state, and textures are unnamed Vulkan images. The GL call list stays T-211's
    apitrace; RenderDoc adds the GPU-side view (attachments, images, pipeline state, per-draw replays).
- **What a capture of the game would need** (later owner-approved launch; not run here):
  1. The same launch environment as `run2.py`, on the live display `DISPLAY=:0`. zink gives no GL on Xvfb (T-210
     rehearsal, `xvfb-zink`). The window must be windowed 800x600 (owner), and the launch must hold
     `work/.proton.lock`. It needs the XCB-enabled build installed now (the XCB-off build never presented, `work/t-212/build.md`).
  2. Pick the frame with T-210/T-211's sync: gdb stops at the swap call `bin:0x53c9e2` with PlayGui `0x56d686`. RenderDoc
     starts a pending capture at a present and ends it at the next one (`vk_core.cpp`:3584-3593, `core.cpp`:1491). To get
     the shot's frame N, arm the capture while the game is stopped at frame N−1's swap stop:
     - In-app API, synchronous and preferred (HYPOTHESIS, rehearse on gltest first): from gdb, call `RENDERDOC_GetAPI(10600, &api)`
       in the mapped i386 `librenderdoc.so` (address from `/proc/<pid>/maps` plus `nm -D` offset), then `api->TriggerCapture()`,
       then continue. Under `winedbg --gdb` the call runs in the PE debugger's view of the same process, so it needs the
       unix-side symbol address and the cdecl ABI.
     - Target control without gdb: `QueueCapture(frameNumber, 1)` with RenderDoc's present count. In gltest that
       count is the app's 0-based frame + 1. Whether the game's count matches is unverified (HYPOTHESIS): its layer device
       is created at the first GL context, so compare against the frame counter T-211 reads at the stop. A
       target-control trigger sent while gdb holds the process is only read after `continue`, so it can land a frame late.
  3. Copy the `.rdc` with target control (`rdtool trigger`'s copy path) or read it from `RENDERDOC_CAPFILE`, then
     `rdtool inspect` it on the host. Check it against T-211's `glReadPixels` back buffer of the same frame before any use.
  4. Cost: RenderDoc logs `descriptor buffers enabled, ALL MEMORY WILL BE MARKED AS BDA` and disables a dozen
     extendedDynamicState3 features for zink (run 1's RenderDoc log; `run2.py` clears `run/` each run, so those lines survive only as quoted here). Expect a slower frame than plain zink, and
     record GL_RENDERER in the provenance.

## Questions

## Attempt log

### Attempt 1 (2026-11-10, re-analyst): oracle PASS, ready for review

- **Interrupted start:** a first worker in this attempt built an XCB-off i386 library (`build32/`), installed it,
  and left scripts under `work/t-212/` (`run.py`, `trigger.py`, `hello.py`, `tool/rdtool.cpp`). Its session ended
  without a log entry. Its results were treated as unverified and checked before use:
  - `file` and `readelf` show ELF32 i386.
  - `ldd` resolves everything to `/usr/lib32`.
  - The manifest's `library_path` is the installed library, and the manifest is byte-identical to the build's.
  - `renderdoccmd --version` reports x86 v1.46 at `e4bd23b6`.
  - Its `run.py` took the Proton lock inside a time-limited wrapper and ran `wineserver -k` outside the lock, which is
    unsafe while T-211 uses the same prefix. It was replaced by `run2.py`: the lock is taken around the whole run, and
    the run refuses to start while any wineserver runs.
  - Its `rdtool` accepted only a target named `wine_preloader` and crashed with SIGSEGV on start: the replay marker
    was not exported, which needs `-rdynamic` (run 1's `run/rdtool.log`, since cleared: "Initialising replay within non-replaying app").
- **Run 1 (XCB-off build):** the layer loaded into gltest (`Created capture device from physical device 0` in run 1's RenderDoc log, since cleared), but the
  target-control API stayed empty (no present seen) and gltest wrote no `gltest.txt` in 100 s. Cause: RenderDoc
  filters out `VK_KHR_xcb_surface` without `ENABLE_XCB` (`vk_core.cpp`:2081, vulkan `CMakeLists.txt`:107-109), and the
  host's 32-bit zink references `vkCreateXcbSurfaceKHR` (strings). That this is what stopped presenting is inferred
  from run 1 against run 2 (HYPOTHESIS until Mesa's source is read).
- **Rebuild:** XCB on, with xcb-util-keysyms 0.4.1 built from source as a static PIC archive under `work/t-212/deps/`.
  A first relink with an `$ORIGIN` runpath gave `RUNPATH [:::::::]` and was dropped. The binaries were reinstalled.
  The recipe and hashes are in `work/t-212/build.md`.
- **Run 2 (XCB build):** the oracle passes. One `.rdc` of one frame was opened by the host `renderdoccmd` and by the
  host 64-bit replay library: 2 draws, the final framebuffer PNG and the bound textures (Notes, "Attempt 1 result").
- Host left clean: no gltest, umu, wineserver or rdtool process of this task remains. The one launch was gltest only;
  the game was not launched.

### Orchestrator review (2026-11-10)

- Re-checked: `binaries/renderdoc-1.46-i386/lib/librenderdoc.so` is ELF 32-bit i386; its `renderdoccmd` reports x86
  v1.46 at `e4bd23b6`; the host's 64-bit `renderdoccmd thumb` reads `work/t-212/rdc/gltest_frame.rdc`; `listing.txt`
  shows frame 312 with two `vkCmdDraw` and their textures and targets. PASS; moved to done. A capture of the game is a
  later owner-approved launch (Notes).
