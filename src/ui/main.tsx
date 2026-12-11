import { render } from "@solidjs/web";
import { App } from "./app.js";
import "./styles.css";

const root = document.getElementById("app");
if (root) render(() => <App />, root);
