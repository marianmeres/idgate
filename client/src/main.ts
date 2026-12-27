/**
 * Starts the page: the colour scheme, the app, and the question the app waits for.
 *
 * @module
 */

import "./app.css";
import { ColorScheme } from "@marianmeres/stuic";
import { mount } from "svelte";
import App from "./App.svelte";
import { start } from "./lib/boot.svelte.ts";

// The order matters. `scheme.js` has set the class on the root element by now, and the
// library learns of it in the second line. Only then may it follow the system, which changes
// the class when it differs from what the library believes is there.
ColorScheme.configure({ key: "idgate:color-scheme" });
ColorScheme.syncFromDom();
ColorScheme.configure({ followSystem: true });

const target = document.getElementById("app");
if (!target) throw new Error("There is no #app in the page");

mount(App, { target });
void start();
