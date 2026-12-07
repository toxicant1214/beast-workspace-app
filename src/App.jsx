import Workspace from "./Workspace";
import "./App.css";
import "./ui-polish.css";
import { UIHost, installAlert } from "./components/ui/ui";

installAlert();

function App() {
  return (
    <>
      <Workspace />
      <UIHost />
    </>
  );
}

export default App;
