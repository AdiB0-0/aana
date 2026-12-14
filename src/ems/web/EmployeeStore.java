package ems.web;

import ems.CsvStorage;
import ems.Employee;
import ems.EmployeeService;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Thread-safe facade over {@link EmployeeService} and {@link CsvStorage}.
 * Every change is written to disk first and applied in memory only if the
 * save succeeded, so the file and the running server never disagree.
 */
public class EmployeeStore {

    /** Thrown for problems the client can fix (bad input, duplicates, missing records). */
    public static class ValidationException extends Exception {
        private final int status;

        public ValidationException(int status, String message) {
            super(message);
            this.status = status;
        }

        public int getStatus() {
            return status;
        }
    }

    private static final int MAX_TEXT = 80;

    private final EmployeeService service = new EmployeeService();
    private final CsvStorage storage;
    private final String loadError;

    public EmployeeStore(CsvStorage storage) {
        this.storage = storage;
        String error = null;
        try {
            for (Employee employee : storage.load()) {
                service.addEmployee(employee);
            }
        } catch (IOException ex) {
            error = ex.getMessage();
        }
        this.loadError = error;
    }

    /** Non-null when the data file could not be read; the store is then read-only. */
    public String getLoadError() {
        return loadError;
    }

    public String getDataFile() {
        return storage.getAbsolutePath();
    }

    public synchronized List<Employee> all() {
        return service.getAllEmployees();
    }

    public synchronized Employee find(String id) {
        return service.findById(id);
    }

    /** Case-insensitive match on ID, name, department or designation. */
    public synchronized List<Employee> search(String query) {
        List<Employee> all = service.getAllEmployees();
        if (query == null || query.trim().isEmpty()) {
            return all;
        }
        String q = query.trim().toLowerCase(Locale.ROOT);
        List<Employee> result = new ArrayList<Employee>();
        for (Employee e : all) {
            if (contains(e.getId(), q) || contains(e.getName(), q)
                    || contains(e.getDepartment(), q) || contains(e.getDesignation(), q)) {
                result.add(e);
            }
        }
        return result;
    }

    public synchronized Employee add(String id, String name, String department,
                                     String designation, Object basicSalary)
            throws ValidationException, IOException {
        ensureWritable();
        String cleanId = text("Employee ID", id).toUpperCase(Locale.ROOT);
        if (!cleanId.matches("[A-Z0-9_-]{1,20}")) {
            throw new ValidationException(400,
                    "Employee ID may contain only letters, digits, '-' and '_' (max 20)");
        }
        if (service.findById(cleanId) != null) {
            throw new ValidationException(409, "An employee with ID " + cleanId + " already exists");
        }
        Employee employee = new Employee(cleanId, text("Name", name), text("Department", department),
                text("Designation", designation), salary(basicSalary));
        List<Employee> updated = service.getAllEmployees();
        updated.add(employee);
        storage.save(updated);
        service.addEmployee(employee);
        return employee;
    }

    public synchronized Employee update(String id, String name, String department,
                                        String designation, Object basicSalary)
            throws ValidationException, IOException {
        ensureWritable();
        Employee existing = require(id);
        Employee replacement = new Employee(existing.getId(), text("Name", name),
                text("Department", department), text("Designation", designation), salary(basicSalary));
        List<Employee> updated = new ArrayList<Employee>();
        for (Employee e : service.getAllEmployees()) {
            updated.add(e == existing ? replacement : e);
        }
        storage.save(updated);
        existing.setName(replacement.getName());
        existing.setDepartment(replacement.getDepartment());
        existing.setDesignation(replacement.getDesignation());
        existing.setBasicSalary(replacement.getBasicSalary());
        return existing;
    }

    public synchronized Employee delete(String id) throws ValidationException, IOException {
        ensureWritable();
        Employee existing = require(id);
        List<Employee> updated = service.getAllEmployees();
        updated.remove(existing);
        storage.save(updated);
        service.removeById(existing.getId());
        return existing;
    }

    /** Adds a sample team, skipping IDs that already exist. Returns how many were added. */
    public synchronized int seedDemoData() throws IOException, ValidationException {
        ensureWritable();
        Object[][] demo = {
            {"EMP001", "Aarav Sharma", "Engineering", "Tech Lead", 92000},
            {"EMP002", "Diya Patel", "Engineering", "Senior Developer", 74000},
            {"EMP003", "Kabir Mehta", "Engineering", "Developer", 48000},
            {"EMP004", "Ananya Iyer", "Design", "Product Designer", 56000},
            {"EMP005", "Rohan Gupta", "Design", "UI Designer", 38000},
            {"EMP006", "Isha Reddy", "Marketing", "Marketing Manager", 66000},
            {"EMP007", "Vihaan Nair", "Marketing", "Content Strategist", 31000},
            {"EMP008", "Meera Joshi", "Finance", "Finance Manager", 81000},
            {"EMP009", "Arjun Verma", "Finance", "Accountant", 29000},
            {"EMP010", "Saanvi Kapoor", "HR", "HR Business Partner", 52000},
            {"EMP011", "Advait Rao", "Operations", "Operations Analyst", 34000},
            {"EMP012", "Kiara Singh", "Operations", "Support Associate", 18500},
        };
        List<Employee> updated = service.getAllEmployees();
        List<Employee> added = new ArrayList<Employee>();
        for (Object[] row : demo) {
            if (service.findById((String) row[0]) == null) {
                Employee e = new Employee((String) row[0], (String) row[1], (String) row[2],
                        (String) row[3], ((Integer) row[4]).doubleValue());
                updated.add(e);
                added.add(e);
            }
        }
        if (!added.isEmpty()) {
            storage.save(updated);
            for (Employee e : added) {
                service.addEmployee(e);
            }
        }
        return added.size();
    }

    // ------------------------------------------------------------ helpers

    private Employee require(String id) throws ValidationException {
        Employee existing = service.findById(id);
        if (existing == null) {
            throw new ValidationException(404, "No employee found with ID " + id);
        }
        return existing;
    }

    private void ensureWritable() throws ValidationException {
        if (loadError != null) {
            throw new ValidationException(503,
                    "Data file could not be read, so changes are disabled: " + loadError);
        }
    }

    private static boolean contains(String value, String q) {
        return value != null && value.toLowerCase(Locale.ROOT).contains(q);
    }

    private static String text(String field, String value) throws ValidationException {
        if (value == null || value.trim().isEmpty()) {
            throw new ValidationException(400, field + " is required");
        }
        String clean = value.trim().replaceAll("\\s+", " ");
        if (clean.length() > MAX_TEXT) {
            throw new ValidationException(400, field + " must be at most " + MAX_TEXT + " characters");
        }
        return clean;
    }

    private static double salary(Object raw) throws ValidationException {
        double value;
        if (raw instanceof Number) {
            value = ((Number) raw).doubleValue();
        } else if (raw instanceof String && !((String) raw).trim().isEmpty()) {
            try {
                value = Double.parseDouble(((String) raw).trim());
            } catch (NumberFormatException ex) {
                throw new ValidationException(400, "Basic salary must be a number");
            }
        } else {
            throw new ValidationException(400, "Basic salary is required");
        }
        if (Double.isNaN(value) || Double.isInfinite(value) || value <= 0) {
            throw new ValidationException(400, "Basic salary must be greater than zero");
        }
        if (value > 100_000_000) {
            throw new ValidationException(400, "Basic salary looks unrealistically large");
        }
        return Math.round(value * 100) / 100.0;
    }
}
