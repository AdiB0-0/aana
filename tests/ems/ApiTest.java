package ems;

import ems.web.EmployeeStore;
import ems.web.Json;
import ems.web.NumberWords;
import ems.web.WebServer;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.List;
import java.util.Map;

/** End-to-end REST API tests against a real server on a random port. Run with: java ems.ApiTest */
public class ApiTest {
    private static String base;

    public static void main(String[] args) throws Exception {
        Path dir = Files.createTempDirectory("ems-api-test-");
        Path csv = dir.resolve("employees.csv");
        WebServer server = new WebServer(0, new EmployeeStore(new CsvStorage(csv.toString())), Paths.get("frontend"));
        server.start();
        base = "http://localhost:" + server.getPort();
        try {
            testJson();
            testWords();
            testCrud(csv);
            testSlipAndStats();
            testStatic();
            System.out.println("ApiTest: all tests passed");
        } finally {
            server.stop();
            Files.deleteIfExists(csv);
            Files.deleteIfExists(dir);
        }
    }

    private static void testJson() {
        Map<String, Object> m = Json.parseObject("{\"a\":\"x, \\\"y\\\" \\u00e9\",\"b\":[1,2.5,true,null],\"c\":{}}");
        check("x, \"y\" é".equals(m.get("a")), "JSON string escapes");
        check(((List<?>) m.get("b")).size() == 4, "JSON array");
        check(Json.write(m.get("a")).equals("\"x, \\\"y\\\" é\""), "JSON round-trip");
        try {
            Json.parse("{\"a\":}");
            check(false, "Bad JSON must fail");
        } catch (IllegalArgumentException expected) {
            // ok
        }
    }

    private static void testWords() {
        check(NumberWords.rupees(43800).equals("Forty Three Thousand Eight Hundred Rupees Only"), "words 43800");
        check(NumberWords.rupees(1234567.5).equals(
                "Twelve Lakh Thirty Four Thousand Five Hundred Sixty Seven Rupees and Fifty Paise Only"), "words lakh");
    }

    private static void testCrud(Path csv) throws Exception {
        Object[] r = call("POST", "/api/employees",
                "{\"id\":\" e101 \",\"name\":\"Alice, \\\"Ace\\\"\",\"department\":\"R&D\",\"designation\":\"Dev\",\"basicSalary\":40000}");
        check((int) r[0] == 201, "Create returns 201: " + r[1]);
        Map<String, Object> created = Json.parseObject((String) r[1]);
        check("E101".equals(created.get("id")), "ID normalised to upper case");
        check(((Double) created.get("net")) == 43800.0, "Net pay for 40,000 basic is 43,800");
        check(new String(Files.readAllBytes(csv), StandardCharsets.UTF_8).contains("E101"), "Persisted to CSV");

        check((int) call("POST", "/api/employees",
                "{\"id\":\"E101\",\"name\":\"B\",\"department\":\"D\",\"designation\":\"X\",\"basicSalary\":1}")[0] == 409,
                "Duplicate rejected");
        check((int) call("POST", "/api/employees",
                "{\"id\":\"E102\",\"name\":\"B\",\"department\":\"D\",\"designation\":\"X\",\"basicSalary\":-5}")[0] == 400,
                "Negative salary rejected");
        check((int) call("POST", "/api/employees", "{oops")[0] == 400, "Malformed JSON rejected");

        r = call("GET", "/api/employees/e101", null);
        check((int) r[0] == 200 && ((String) r[1]).contains("Alice, \\\"Ace\\\""), "Search by ID");
        check((int) call("GET", "/api/employees/NOPE", null)[0] == 404, "Missing ID is 404");

        r = call("PUT", "/api/employees/E101",
                "{\"name\":\"Alice\",\"department\":\"R&D\",\"designation\":\"Lead\",\"basicSalary\":\"60000\"}");
        check((int) r[0] == 200 && ((String) r[1]).contains("\"designation\":\"Lead\""), "Update: " + r[1]);

        r = call("GET", "/api/employees?q=lead", null);
        check(((List<?>) Json.parse((String) r[1])).size() == 1, "Text search");

        check((int) call("DELETE", "/api/employees/E101", null)[0] == 200, "Delete");
        check((int) call("GET", "/api/employees/E101", null)[0] == 404, "Deleted employee gone");
    }

    private static void testSlipAndStats() throws Exception {
        Object[] r = call("POST", "/api/demo", "{}");
        check(((String) r[1]).contains("\"added\":12"), "Demo data seeded");
        r = call("GET", "/api/slip/EMP003?month=2026-02", null);
        check((int) r[0] == 200, "Slip 200");
        Map<String, Object> slip = Json.parseObject((String) r[1]);
        check("February 2026".equals(slip.get("period")), "Slip period");
        check(((Double) slip.get("payDays")) == 28.0, "Pay days");
        check((int) call("GET", "/api/slip/EMP003?month=bad", null)[0] == 400, "Bad month rejected");
        r = call("POST", "/api/calculate", "{\"basicSalary\":40000}");
        check(((String) r[1]).contains("\"net\":43800"), "Calculator preview");
        r = call("GET", "/api/stats", null);
        Map<String, Object> stats = Json.parseObject((String) r[1]);
        check(((Double) stats.get("count")) == 12.0, "Stats count");
        check(((List<?>) stats.get("topEarners")).size() == 5, "Top earners");
    }

    private static void testStatic() throws Exception {
        if (Files.isRegularFile(Paths.get("frontend", "index.html"))) {
            check((int) call("GET", "/", null)[0] == 200, "Index served");
        }
        check((int) call("GET", "/../src/ems/Main.java", null)[0] == 404, "Traversal blocked");
        check((int) call("GET", "/%2e%2e/src/ems/Main.java", null)[0] == 404, "Encoded traversal blocked");
    }

    private static Object[] call(String method, String path, String body) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(base + path).openConnection();
        c.setRequestMethod(method);
        if (body != null) {
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            try (OutputStream os = c.getOutputStream()) {
                os.write(body.getBytes(StandardCharsets.UTF_8));
            }
        }
        int code = c.getResponseCode();
        InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        if (in != null) {
            try (InputStream s = in) {
                byte[] buf = new byte[4096];
                int n;
                while ((n = s.read(buf)) != -1) {
                    out.write(buf, 0, n);
                }
            }
        }
        return new Object[] {code, new String(out.toByteArray(), StandardCharsets.UTF_8)};
    }

    private static void check(boolean condition, String message) {
        if (!condition) {
            throw new AssertionError(message);
        }
    }
}
