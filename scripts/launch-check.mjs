// Start the built app, make sure it stays open, and save window.png.
import { execFileSync, spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const run = (command, ...args) =>
  execFileSync(command, args, { stdio: "inherit" });
const powershell = (script) =>
  run("pwsh", "-NoProfile", "-Command", script);
const system = {
  darwin: {
    app: "target/release/ani-desk",
    skipSetup() {},
    picture: () => run("screencapture", "-x", "window.png"),
  },
  win32: {
    app: "target/release/ani-desk.exe",
    skipSetup: () =>
      powershell(`Add-Type -AssemblyName System.Windows.Forms
        (New-Object -ComObject WScript.Shell).AppActivate('ani-desk') | Out-Null
        Start-Sleep 1
        [System.Windows.Forms.SendKeys]::SendWait('{TAB}{ENTER}')`),
    picture: () =>
      powershell(`Add-Type -AssemblyName System.Windows.Forms, System.Drawing
        $area = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
        $image = [System.Drawing.Bitmap]::new($area.Width, $area.Height)
        [System.Drawing.Graphics]::FromImage($image).CopyFromScreen(0, 0, 0, 0, $image.Size)
        $image.Save("$pwd/window.png")`),
  },
  linux: {
    app: "target/release/ani-desk",
    skipSetup() {
      run("sh", "-c", "xdotool search --onlyvisible --name ani-desk windowfocus; xdotool key Tab Return");
    },
    picture: () => run("import", "-window", "root", "window.png"),
  },
}[process.platform];

if (process.platform === "linux" && !process.env.DISPLAY) {
  run("xvfb-run", "-a", "-s", "-screen 0 1440x900x24", "dbus-run-session", process.execPath, ...process.argv.slice(1));
  process.exit();
}
if (process.platform === "win32")
  powershell("Set-DisplayResolution -Width 1920 -Height 1080 -Force -ErrorAction Continue");

const app = spawn(system.app, { stdio: "inherit" });
let closed;
app.on("error", (error) => (closed = error.message));
app.on("exit", (code) => (closed = `exit code ${code}`));
await sleep(12_000);
if (!closed) system.skipSetup();
await sleep(8_000);
if (closed) {
  console.error(`ani-desk did not stay open: ${closed}`);
  process.exit(1);
}
try {
  system.picture();
} catch (error) {
  console.warn(`No picture: ${error.message}`);
}
app.kill();
process.exit();
