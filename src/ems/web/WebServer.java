package ems.web;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import ems.CsvStorage;
import ems.Employee;
import ems.SalaryCalculator;
import ems.SalarySlip;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Embedded HTTP server (JDK {@code com.sun.net.httpserver}) exposing a JSON REST API
 * and serving the static web frontend. No external libraries.
 *
 * <pre>
 * GET    /api/health                  server + data-file status
 * GET    /api/config                  salary rules (rates and tax slabs)
 * GET    /api/employees?q=text        list / filter employees (with computed pay)
 * POST   /api/employees               add an employee
 * GET    /api/employees/{id}          one employee by ID
 * PUT    /api/employees/{id}          update an employee
 * DELETE /api/employees/{id}          remove an employee
 * POST   /api/calculate               salary breakdown for {"basicSalary": n}
 * GET    /api/slip/{id}?month=YYYY-MM salary slip
 * GET    /api/stats                   dashboard analytics
 * POST   /api/demo                    load a sample team
 * </pre>
 */
public class WebServer {

    private static final int MAX_BODY = 64 * 1024;
    private static final DateTimeFormatter PERIOD =
            DateTimeFormatter.ofPattern("MMMM yyyy", Locale.ENGLISH);

    private final EmployeeStore store;
    private final SalaryCalculator calculator = new SalaryCalculator();
    private final Path webRoot;
    private final HttpServer server;
    private final ExecutorService executor;

    public WebServer(int port, EmployeeStore store, Path webRoot) throws IOException {
        this.store = store;
        this.webRoot = webRoot.toAbsolutePath().normalize();
        this.server = HttpServer.create(new InetSocketAddress(port), 0);
        this.executor = Executors.newFixedThreadPool(8);
        server.createContext("/api/", this::handleApi);
        server.createContext("/", this::handleStatic);
        server.setExecutor(executor);
    }

    public void start() {
        server.start();
    }

    public void stop() {
        server.stop(0);
        executor.shutdownNow();
    }

    public int getPort() {
        return server.getAddress().getPort();
    }

    public static void main(String[] args) throws IOException {
        int port = 8080;
        if (args.length > 0) {
            port = Integer.parseInt(args[0]);
        } else if (System.getenv("PORT") != null) {
            port = Integer.parseInt(System.getenv("PORT"));
        }
        EmployeeStore store = new EmployeeStore(new CsvStorage("employees.csv"));
        Path root = Paths.get("frontend");
        if (!Files.isDirectory(root)) {
            System.err.println("WARNING: 'frontend' folder not found in " +
                    Paths.get("").toAbsolutePath() + " - run the server from the project folder.");
        }
        WebServer web = new WebServer(port, store, root);
        web.start();

        System.out.println();
        System.out.println("  ╭──────────────────────────────────────────────╮");
        System.out.println("  │   PAYROLL//OS  ·  Employee Management System  │");
        System.out.println("  ╰──────────────────────────────────────────────╯");
        System.out.println("  Dashboard : http://localhost:" + web.getPort());
        System.out.println("  Data file : " + store.getDataFile());
        System.out.println("  Employees : " + store.all().size());
        if (store.getLoadError() != null) {
            System.out.println("  !! READ-ONLY: " + store.getLoadError());
        }
        System.out.println("  Press Ctrl+C to stop.");
    }

    // ================================================================ API

    private void handleApi(HttpExchange ex) throws IOException {
        try {
            String method = ex.getRequestMethod();
            if ("OPTIONS".equals(method)) {
                send(ex, 204, null);
                return;
            }
            String[] parts = ex.getRequestURI().getPath().replaceAll("/+$", "").split("/");
            // parts: ["", "api", resource, id?]
            String resource = parts.length > 2 ? parts[2] : "";
            String id = parts.length > 3 ? URLDecoder.decode(parts[3], "UTF-8") : null;
            Map<String, String> query = query(ex);

            switch (resource) {
                case "health":
                    requireMethod(method, "GET");
                    sendJson(ex, 200, health());
                    return;
                case "config":
                    requireMethod(method, "GET");
                    sendJson(ex, 200, config());
                    return;
                case "employees":
                    employees(ex, method, id, query);
                    return;
                case "calculate":
                    requireMethod(method, "POST");
                    Map<String, Object> body = body(ex);
                    double basic = toDouble(body.get("basicSalary"));
                    if (!(basic > 0) || Double.isInfinite(basic)) {
                        throw new EmployeeStore.ValidationException(400, "Basic salary must be greater than zero");
                    }
                    sendJson(ex, 200, breakdown(calculator.generateSlip(
                            new Employee("PREVIEW", "-", "-", "-", basic))));
                    return;
                case "slip":
                    requireMethod(method, "GET");
                    String slipId = id != null ? id : query.get("id");
                    Employee emp = store.find(slipId);
                    if (emp == null) {
                        throw new EmployeeStore.ValidationException(404, "No employee found with ID " + slipId);
                    }
                    sendJson(ex, 200, slip(emp, query.get("month")));
                    return;
                case "stats":
                    requireMethod(method, "GET");
                    sendJson(ex, 200, stats());
                    return;
                case "demo":
                    requireMethod(method, "POST");
                    int added = store.seedDemoData();
                    Map<String, Object> result = new LinkedHashMap<String, Object>();
                    result.put("added", added);
                    sendJson(ex, 200, result);
                    return;
                default:
                    throw new EmployeeStore.ValidationException(404, "Unknown endpoint");
            }
        } catch (EmployeeStore.ValidationException e) {
            sendError(ex, e.getStatus(), e.getMessage());
        } catch (IllegalArgumentException e) {
            sendError(ex, 400, e.getMessage());
        } catch (IOException e) {
            sendError(ex, 500, "Could not save data: " + e.getMessage());
        } catch (RuntimeException e) {
            e.printStackTrace();
            sendError(ex, 500, "Unexpected server error");
        }
    }

    private void employees(HttpExchange ex, String method, String id, Map<String, String> query)
            throws IOException, EmployeeStore.ValidationException {
        if (id == null) {
            if ("GET".equals(method)) {
                List<Object> list = new ArrayList<Object>();
                for (Employee e : store.search(query.get("q"))) {
                    list.add(employeeWithPay(e));
                }
                sendJson(ex, 200, list);
            } else if ("POST".equals(method)) {
                Map<String, Object> b = body(ex);
                Employee e = store.add(str(b.get("id")), str(b.get("name")), str(b.get("department")),
                        str(b.get("designation")), b.get("basicSalary"));
                sendJson(ex, 201, employeeWithPay(e));
            } else {
                throw new EmployeeStore.ValidationException(405, "Method not allowed");
            }
            return;
        }
        switch (method) {
            case "GET": {
                Employee e = store.find(id);
                if (e == null) {
                    throw new EmployeeStore.ValidationException(404, "No employee found with ID " + id);
                }
                sendJson(ex, 200, employeeWithPay(e));
                return;
            }
            case "PUT": {
                Map<String, Object> b = body(ex);
                Employee e = store.update(id, str(b.get("name")), str(b.get("department")),
                        str(b.get("designation")), b.get("basicSalary"));
                sendJson(ex, 200, employeeWithPay(e));
                return;
            }
            case "DELETE": {
                Employee e = store.delete(id);
                sendJson(ex, 200, employee(e));
                return;
            }
            default:
                throw new EmployeeStore.ValidationException(405, "Method not allowed");
        }
    }

    // ================================================================ JSON views

    private Map<String, Object> health() {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("status", "ok");
        m.put("employees", store.all().size());
        m.put("dataFile", store.getDataFile());
        m.put("readOnly", store.getLoadError() != null);
        m.put("loadError", store.getLoadError());
        m.put("java", System.getProperty("java.version"));
        return m;
    }

    private Map<String, Object> config() {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("hraRate", SalaryCalculator.hraRate());
        m.put("daRate", SalaryCalculator.daRate());
        m.put("taRate", SalaryCalculator.taRate());
        m.put("pfRate", SalaryCalculator.pfRate());
        m.put("slab1Limit", SalaryCalculator.slab1Limit());
        m.put("slab2Limit", SalaryCalculator.slab2Limit());
        m.put("slab2Rate", SalaryCalculator.slab2Rate());
        m.put("slab3Rate", SalaryCalculator.slab3Rate());
        m.put("currency", "INR");
        return m;
    }

    private static Map<String, Object> employee(Employee e) {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("id", e.getId());
        m.put("name", e.getName());
        m.put("department", e.getDepartment());
        m.put("designation", e.getDesignation());
        m.put("basicSalary", e.getBasicSalary());
        return m;
    }

    private Map<String, Object> employeeWithPay(Employee e) {
        SalarySlip s = calculator.generateSlip(e);
        Map<String, Object> m = employee(e);
        m.put("gross", round(s.getGrossSalary()));
        m.put("deductions", round(s.getTotalDeductions()));
        m.put("net", round(s.getNetSalary()));
        return m;
    }

    private static Map<String, Object> breakdown(SalarySlip s) {
        double gross = s.getGrossSalary();
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("basic", round(s.getEmployee().getBasicSalary()));
        m.put("hra", round(s.getHra()));
        m.put("da", round(s.getDa()));
        m.put("ta", round(s.getTa()));
        m.put("allowances", round(s.getHra() + s.getDa() + s.getTa()));
        m.put("gross", round(gross));
        m.put("pf", round(s.getProvidentFund()));
        m.put("tax", round(s.getIncomeTax()));
        m.put("taxRate", SalaryCalculator.taxRateFor(gross));
        m.put("deductions", round(s.getTotalDeductions()));
        m.put("net", round(s.getNetSalary()));
        m.put("annualNet", round(s.getNetSalary() * 12));
        m.put("netInWords", NumberWords.rupees(round(s.getNetSalary())));
        return m;
    }

    private Map<String, Object> slip(Employee e, String month) throws EmployeeStore.ValidationException {
        YearMonth period;
        try {
            period = month == null || month.isEmpty() ? YearMonth.now() : YearMonth.parse(month);
        } catch (DateTimeParseException ex) {
            throw new EmployeeStore.ValidationException(400, "Month must look like 2026-12");
        }
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("slipNo", "SLP-" + period.toString().replace("-", "") + "-" + e.getId());
        m.put("period", period.format(PERIOD));
        m.put("month", period.toString());
        m.put("payDays", period.lengthOfMonth());
        m.put("issuedOn", LocalDate.now().toString());
        m.put("employee", employee(e));
        m.put("pay", breakdown(calculator.generateSlip(e)));
        return m;
    }

    private Map<String, Object> stats() {
        List<Employee> all = store.all();
        double basic = 0, gross = 0, deductions = 0, net = 0, tax = 0, pf = 0;
        Map<String, double[]> depts = new TreeMap<String, double[]>(String.CASE_INSENSITIVE_ORDER);
        int[] bands = new int[3];
        List<Map<String, Object>> withPay = new ArrayList<Map<String, Object>>();
        for (Employee e : all) {
            SalarySlip s = calculator.generateSlip(e);
            basic += e.getBasicSalary();
            gross += s.getGrossSalary();
            deductions += s.getTotalDeductions();
            net += s.getNetSalary();
            tax += s.getIncomeTax();
            pf += s.getProvidentFund();
            double[] d = depts.get(e.getDepartment());
            if (d == null) {
                d = new double[3];
                depts.put(e.getDepartment(), d);
            }
            d[0]++;
            d[1] += s.getNetSalary();
            d[2] += s.getGrossSalary();
            double rate = SalaryCalculator.taxRateFor(s.getGrossSalary());
            bands[rate == 0 ? 0 : rate == SalaryCalculator.slab2Rate() ? 1 : 2]++;
            withPay.add(employeeWithPay(e));
        }
        withPay.sort(Comparator.comparingDouble((Map<String, Object> x) -> (Double) x.get("net")).reversed());

        List<Object> deptList = new ArrayList<Object>();
        for (Map.Entry<String, double[]> entry : depts.entrySet()) {
            Map<String, Object> d = new LinkedHashMap<String, Object>();
            d.put("name", entry.getKey());
            d.put("count", (int) entry.getValue()[0]);
            d.put("net", round(entry.getValue()[1]));
            d.put("gross", round(entry.getValue()[2]));
            deptList.add(d);
        }
        Map<String, Object> taxBands = new LinkedHashMap<String, Object>();
        taxBands.put("zero", bands[0]);
        taxBands.put("five", bands[1]);
        taxBands.put("ten", bands[2]);

        Map<String, Object> m = new LinkedHashMap<String, Object>();
        int n = all.size();
        m.put("count", n);
        m.put("departmentCount", depts.size());
        m.put("totalBasic", round(basic));
        m.put("totalGross", round(gross));
        m.put("totalDeductions", round(deductions));
        m.put("totalNet", round(net));
        m.put("totalTax", round(tax));
        m.put("totalPf", round(pf));
        m.put("averageNet", n == 0 ? 0.0 : round(net / n));
        m.put("departments", deptList);
        m.put("taxBands", taxBands);
        m.put("topEarners", withPay.subList(0, Math.min(5, withPay.size())));
        return m;
    }

    // ================================================================ static files

    private void handleStatic(HttpExchange ex) throws IOException {
        if (!"GET".equals(ex.getRequestMethod()) && !"HEAD".equals(ex.getRequestMethod())) {
            sendError(ex, 405, "Method not allowed");
            return;
        }
        String path = URLDecoder.decode(ex.getRequestURI().getPath(), "UTF-8");
        if (path.endsWith("/")) {
            path += "index.html";
        }
        Path file = webRoot.resolve(path.substring(1)).normalize();
        if (!file.startsWith(webRoot) || !Files.isRegularFile(file)) {
            byte[] notFound = "404 Not Found".getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().set("Content-Type", "text/plain; charset=utf-8");
            ex.sendResponseHeaders(404, notFound.length);
            try (OutputStream os = ex.getResponseBody()) {
                os.write(notFound);
            }
            return;
        }
        byte[] bytes = Files.readAllBytes(file);
        ex.getResponseHeaders().set("Content-Type", contentType(file.getFileName().toString()));
        ex.getResponseHeaders().set("Cache-Control", "no-cache");
        ex.getResponseHeaders().set("X-Content-Type-Options", "nosniff");
        if ("HEAD".equals(ex.getRequestMethod())) {
            ex.sendResponseHeaders(200, -1);
            ex.close();
            return;
        }
        ex.sendResponseHeaders(200, bytes.length);
        try (OutputStream os = ex.getResponseBody()) {
            os.write(bytes);
        }
    }

    private static String contentType(String name) {
        String n = name.toLowerCase(Locale.ROOT);
        if (n.endsWith(".html")) return "text/html; charset=utf-8";
        if (n.endsWith(".css")) return "text/css; charset=utf-8";
        if (n.endsWith(".js")) return "text/javascript; charset=utf-8";
        if (n.endsWith(".json")) return "application/json; charset=utf-8";
        if (n.endsWith(".svg")) return "image/svg+xml";
        if (n.endsWith(".png")) return "image/png";
        if (n.endsWith(".ico")) return "image/x-icon";
        if (n.endsWith(".woff2")) return "font/woff2";
        return "application/octet-stream";
    }

    // ================================================================ helpers

    private static void requireMethod(String actual, String expected) throws EmployeeStore.ValidationException {
        if (!expected.equals(actual)) {
            throw new EmployeeStore.ValidationException(405, "Use " + expected + " for this endpoint");
        }
    }

    private static Map<String, Object> body(HttpExchange ex) throws IOException {
        byte[] buffer = new byte[MAX_BODY + 1];
        int total = 0;
        try (InputStream in = ex.getRequestBody()) {
            int read;
            while (total < buffer.length && (read = in.read(buffer, total, buffer.length - total)) != -1) {
                total += read;
            }
        }
        if (total > MAX_BODY) {
            throw new IllegalArgumentException("Request body too large");
        }
        return Json.parseObject(new String(buffer, 0, total, StandardCharsets.UTF_8));
    }

    private static Map<String, String> query(HttpExchange ex) throws IOException {
        Map<String, String> map = new LinkedHashMap<String, String>();
        String raw = ex.getRequestURI().getRawQuery();
        if (raw == null) {
            return map;
        }
        for (String pair : raw.split("&")) {
            int eq = pair.indexOf('=');
            String key = eq < 0 ? pair : pair.substring(0, eq);
            String value = eq < 0 ? "" : pair.substring(eq + 1);
            map.put(URLDecoder.decode(key, "UTF-8"), URLDecoder.decode(value, "UTF-8"));
        }
        return map;
    }

    private static String str(Object o) {
        return o == null ? null : o instanceof Double && (Double) o == Math.rint((Double) o)
                ? String.valueOf(((Double) o).longValue()) : o.toString();
    }

    private static double toDouble(Object o) {
        if (o instanceof Number) {
            return ((Number) o).doubleValue();
        }
        if (o instanceof String) {
            try {
                return Double.parseDouble(((String) o).trim());
            } catch (NumberFormatException ignored) {
                return Double.NaN;
            }
        }
        return Double.NaN;
    }

    private static double round(double v) {
        return Math.round(v * 100) / 100.0;
    }

    private static void sendError(HttpExchange ex, int status, String message) throws IOException {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("error", message);
        sendJson(ex, status, m);
    }

    private static void sendJson(HttpExchange ex, int status, Object value) throws IOException {
        send(ex, status, Json.write(value));
    }

    private static void send(HttpExchange ex, int status, String json) throws IOException {
        ex.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
        ex.getResponseHeaders().set("Cache-Control", "no-store");
        ex.getResponseHeaders().set("Access-Control-Allow-Origin", "*");
        ex.getResponseHeaders().set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
        ex.getResponseHeaders().set("Access-Control-Allow-Headers", "Content-Type");
        if (json == null) {
            ex.sendResponseHeaders(status, -1);
            ex.close();
            return;
        }
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        ex.sendResponseHeaders(status, bytes.length);
        try (OutputStream os = ex.getResponseBody()) {
            os.write(bytes);
        }
    }
}
