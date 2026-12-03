import { createRoot } from "react-dom/client";
import Home from "./pages/Home";
import "./index.css";
import "./cury.css";
import "./styles/design-system.css";
import "./styles/dashboard.css";

createRoot(document.getElementById("root")!).render(<Home />);
