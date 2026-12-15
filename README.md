# aana — Employee Management System

An application to maintain employee details  salary slips provide documents and calculate salaries.

- **Backend:** Core Java only (JDK `com.sun.net.httpserver`). No frameworks, no external libraries, no build tool.
- **Frontend:** HTML + CSS, with a small vanilla JavaScript file that calls the Java REST API.
- **Storage:** `employees.csv` in the folder you run the server from.

| Requirement | Where |
| --- | --- |
| Add employee information | **Add Employee** page → `POST /api/employees` (edit and delete are also supported) |
| Calculate basic salary and allowances | `SalaryCalculator` → HRA, DA, TA, gross. A live breakdown appears as you type |
| Calculate deductions | `SalaryCalculator` → PF and income tax |
| Generate salary slips | **Salary Slip** page: choose a month, then print or save as PDF, or download a `.txt` copy |
| Search employee records by ID | **Search by ID** page, the `Ctrl+K` quick finder, `GET /api/employees/{id}` |

## Run it

You need JDK 11 or later (the project was tested on JDK 26). From the project folder, in PowerShell:

```powershell
New-Item -ItemType Directory -Force build
```

```powershell
javac -encoding UTF-8 -d build src\ems\*.java src\ems\web\*.java src\ems\ui\*.java tests\ems\*.java
```

```powershell
java -cp build ems.Main
```

Then open **http://localhost:8080**. If the payroll is empty, click **Load sample team** to add 12 sample employees. To use a different port, run `java -cp build ems.Main 9090`. Press `Ctrl+C` to stop the server.

Start the server from the project folder, because it serves the `frontend` folder by a relative path.

## Frontend highlights

-An animated dark background with cursor-following glow effects and a persistent light/dark theme toggle.

-An interactive dashboard featuring animated statistics, department donut charts, payroll bars, top earner rankings, tax bands and a scrolling ticker.

-Employee management with card and sortable table views, advanced filters and CSV export functionality.
- The add/edit form uses floating labels, a salary slider and a live breakdown calculated by the Java backend, and shows confetti when you save.
- Search by ID shows a profile card and a pay breakdown, or a 404 screen when nothing matches.
- A print-ready A4 salary slip with net pay in words (Indian numbering), a slip number, a stamp and a signature.
- `Ctrl+K` (or `/`) opens a quick finder for employees and commands.
- The layout adapts to phones with a bottom navigation bar, and animations are reduced when the system asks for reduced motion.

## REST API

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Server status and data file location |
| GET | `/api/config` | Salary rates and tax slabs |
| GET | `/api/employees?q=text` | List employees, or filter them, with computed pay |
| POST | `/api/employees` | Add an employee `{id, name, department, designation, basicSalary}` |
| GET / PUT / DELETE | `/api/employees/{id}` | Read, update or delete one employee (ID is case-insensitive) |
| POST | `/api/calculate` | Breakdown for `{basicSalary}` |
| GET | `/api/slip/{id}?month=YYYY-MM` | Salary slip data |
| GET | `/api/stats` | Dashboard analytics |
| POST | `/api/demo` | Add the sample team (skips IDs that already exist) |

## Project layout

```text
src/ems/            Employee, SalaryCalculator, SalarySlip, EmployeeService, CsvStorage, Main
src/ems/web/        WebServer (HTTP + routing), EmployeeStore (thread-safe, save-first), Json, NumberWords
src/ems/ui/         Optional Swing desktop client (run ems.ui.MainFrame)
frontend/           index.html, css/styles.css, js/app.js
tests/ems/          StorageTest, UiSmokeTest, ApiTest (plain Java, no JUnit)
```

## Demonstration salary rules

All values are monthly, in rupees. These rates are project examples, **not real statutory tax or PF rules**.

- HRA 20%, DA 10% and TA 5% of basic salary.
- Gross = basic + allowances.
- PF = 12% of basic salary.
- Tax = 0% of gross up to ₹25,000, 5% of the **entire gross** up to ₹50,000, and 10% of the **entire gross** above that. This is not progressive taxation.
- Net = gross − PF − tax.

Example, with a basic salary of ₹40,000: gross = 54,000, PF = 4,800, tax = 5,400, net = **43,800**.

## Tests

After compiling, run:

```powershell
java -cp build ems.StorageTest
```

```powershell
java "-Djava.awt.headless=true" -cp build ems.UiSmokeTest
```

```powershell
java -cp build ems.ApiTest
```

`ApiTest` starts a real server on a random port with a temporary CSV file. It covers create, read, update, delete, validation, duplicate IDs, malformed JSON, slips, stats and path-traversal protection.

## Data file notes

Every change is written to `employees.csv` before it is applied in memory, using a temporary file followed by an atomic rename. If the file is malformed, the server starts in read-only mode instead of overwriting it, and the sidebar shows **Read-only data**. Run only one server or desktop app against the same file at a time.
