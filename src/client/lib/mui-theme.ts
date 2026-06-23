import { createTheme } from "@mui/material/styles";

export const appMuiTheme = createTheme({
  palette: {
    mode: "dark",
    primary: {
      main: "#4ea4ff"
    },
    secondary: {
      main: "#8b6ce2"
    },
    background: {
      default: "#0f1722",
      paper: "#17212b"
    }
  },
  shape: {
    borderRadius: 18
  },
  typography: {
    fontFamily: '"Avenir Next", "Trebuchet MS", "Segoe UI", sans-serif',
    button: {
      textTransform: "none",
      fontWeight: 700
    }
  },
  components: {
    MuiPaper: {
      styleOverrides: {
        root: {
          backgroundImage: "none"
        }
      }
    },
    MuiButton: {
      defaultProps: {
        disableElevation: true
      }
    }
  }
});
