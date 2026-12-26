import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { FloatingPaperNote } from "./components/FloatingPaperNote";
import "./index.css";

const params = new URLSearchParams(window.location.search);
const isPaperWindow = params.get("mode") === "paper";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {isPaperWindow ? <FloatingPaperNote /> : <App />}
  </React.StrictMode>
);
