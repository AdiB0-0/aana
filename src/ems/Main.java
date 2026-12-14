package ems;

import ems.web.WebServer;

/**
 * Entry point: starts the embedded web server (REST API + web dashboard).
 * Usage: {@code java -cp build ems.Main [port]} from the project folder.
 * The Swing desktop client is {@code ems.ui.MainFrame}.
 */
public class Main {
    public static void main(String[] args) throws Exception {
        WebServer.main(args);
    }
}
