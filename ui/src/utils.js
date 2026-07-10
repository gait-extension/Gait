"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.once = once;
const react_1 = require("react");
function once(fn) {
    (0, react_1.useEffect)(fn, []);
}
//# sourceMappingURL=utils.js.map