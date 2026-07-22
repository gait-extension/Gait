"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const client_1 = require("react-dom/client");
const react_1 = require("react");
const App_1 = require("./App");
let container = document.getElementById("app");
let root = (0, client_1.createRoot)(container);
root.render(<react_1.StrictMode>
    <App_1.App />
  </react_1.StrictMode>);
//# sourceMappingURL=index.js.map