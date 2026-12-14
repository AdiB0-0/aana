// Where the aana Java backend lives.
// Empty string = the same server that serves this page (local run: java -cp build ems.Main).
// On Vercel, the page is static, so API calls go to the Render backend instead.
window.AANA_API = ["localhost", "127.0.0.1"].includes(location.hostname)
    ? ""
    : "https://aana-api.onrender.com"; // <-- replace with your Render URL
