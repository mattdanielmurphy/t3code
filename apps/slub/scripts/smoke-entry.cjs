const { app, BrowserWindow } = require("electron");
console.log("Slub smoke entry loaded");
const exit = app.exit.bind(app);
app.exit = (code) => {
  console.error("Slub exit", code, new Error().stack);
  exit(code);
};
process.on("uncaughtException", (error) => console.error("Slub startup exception", error));
process.on("unhandledRejection", (error) => console.error("Slub startup rejection", error));
app.setPath("userData", process.env.T3CODE_HOME + "/electron");
app.setActivationPolicy("prohibited");
app.focus = () => {};
for (const method of ["show", "showInactive", "focus", "moveTop"])
  BrowserWindow.prototype[method] = function () {};
require("../dist/app/apps/desktop/dist-electron/boot.cjs");
