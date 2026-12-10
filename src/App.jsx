import Workspace from "./Workspace";
import "./App.css";
import "./ui-polish.css";
import "./theme-clay.css";
import { UIHost, installAlert } from "./components/ui/ui";
import AppRefresh from "./components/AppRefresh";

installAlert();

function App() {
  return (
    <>
      <Workspace />
      <UIHost />
      <AppRefresh />
    </>
  );
}

export default App;
