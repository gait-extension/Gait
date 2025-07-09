import { useEffect } from "react";

export function once(fn: () => void) {
    useEffect(fn, []);
}