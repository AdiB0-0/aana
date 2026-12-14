/* =====================================================================
   aana — frontend logic (vanilla JS, talks to the Java REST API)
   ===================================================================== */
(() => {
    "use strict";

    const $ = (sel, root = document) => root.querySelector(sel);
    const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

    const state = {
        employees: [],
        stats: null,
        config: null,
        layout: localStorage.getItem("ems.layout") || "grid",
        editing: null,
        currentSlip: null,
    };

    // ------------------------------------------------------------ utils

    const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: 0 });
    const inr2 = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: 2 });
    const money = (n) => inr.format(Math.round((n || 0) * 100) / 100);
    const money2 = (n) => inr2.format(n || 0);
    const compact = (n) => {
        if (n >= 1e7) return (n / 1e7).toFixed(2).replace(/\.?0+$/, "") + " Cr";
        if (n >= 1e5) return (n / 1e5).toFixed(2).replace(/\.?0+$/, "") + " L";
        if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "k";
        return String(Math.round(n));
    };
    const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const initials = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
    const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

    const PALETTE = [
        ["#c6ff3d", "#22d3ee"], ["#8b5cf6", "#ff4fd8"], ["#22d3ee", "#8b5cf6"], ["#ff8a3d", "#ff4fd8"],
        ["#c6ff3d", "#8b5cf6"], ["#ff4fd8", "#ff8a3d"], ["#22d3ee", "#c6ff3d"], ["#a78bfa", "#22d3ee"],
    ];
    const CHART = ["#c6ff3d", "#22d3ee", "#8b5cf6", "#ff4fd8", "#ff8a3d", "#60a5fa", "#f472b6", "#34d399"];
    const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
    const colors = (id) => PALETTE[hash(id) % PALETTE.length];
    const gradVars = (id) => { const [a, b] = colors(id); return `--card-grad:linear-gradient(135deg,${a},${b});--c1:${a}`; };
    const avatar = (e, cls = "") => `<span class="avatar ${cls}" style="${gradVars(e.id)}">${esc(initials(e.name))}</span>`;

    const ICON = {
        edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13 7 4 4"/></svg>',
        slip: '<svg viewBox="0 0 24 24"><path d="M6 2h9l5 5v15H6z"/><path d="M14 2v6h6M9 13h6M9 17h6"/></svg>',
        trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
        user: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>',
        go: '<svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
        check: '<svg viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg>',
        x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    };

    // ------------------------------------------------------------ API

    async function api(path, opts = {}) {
        const res = await fetch(path, {
            method: opts.method || "GET",
            headers: opts.body ? { "Content-Type": "application/json" } : undefined,
            body: opts.body ? JSON.stringify(opts.body) : undefined,
        });
        let data = null;
        try { data = await res.json(); } catch { /* empty body */ }
        if (!res.ok) throw new Error((data && data.error) || `Request failed (${res.status})`);
        return data;
    }

    async function refresh() {
        const [employees, stats] = await Promise.all([api("/api/employees"), api("/api/stats")]);
        state.employees = employees;
        state.stats = stats;
        $("#navCount").textContent = employees.length;
        fillDeptOptions();
        fillSlipOptions();
    }

    // ------------------------------------------------------------ toasts, modal, confetti

    function toast(msg, type = "ok") {
        const el = document.createElement("div");
        el.className = `toast ${type === "err" ? "err" : ""}`;
        el.innerHTML = `<span class="t-ico">${type === "err" ? ICON.x : ICON.check}</span><span>${esc(msg)}</span>`;
        $("#toasts").appendChild(el);
        setTimeout(() => { el.classList.add("out"); setTimeout(() => el.remove(), 400); }, 3600);
    }

    function confirmModal(title, body, okLabel = "Delete") {
        return new Promise((resolve) => {
            const ov = $("#modalOverlay");
            $("#modalTitle").textContent = title;
            $("#modalBody").textContent = body;
            $("#modalOk").textContent = okLabel;
            ov.hidden = false;
            $("#modalCancel").focus();
            const done = (v) => { ov.hidden = true; cleanup(); resolve(v); };
            const onOk = () => done(true), onNo = () => done(false);
            const onKey = (e) => { if (e.key === "Escape") done(false); };
            const onBg = (e) => { if (e.target === ov) done(false); };
            const cleanup = () => {
                $("#modalOk").removeEventListener("click", onOk);
                $("#modalCancel").removeEventListener("click", onNo);
                document.removeEventListener("keydown", onKey);
                ov.removeEventListener("click", onBg);
            };
            $("#modalOk").addEventListener("click", onOk);
            $("#modalCancel").addEventListener("click", onNo);
            document.addEventListener("keydown", onKey);
            ov.addEventListener("click", onBg);
        });
    }

    function confetti(x = innerWidth / 2, y = innerHeight / 2) {
        if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        const cols = ["#c6ff3d", "#22d3ee", "#8b5cf6", "#ff4fd8", "#ff8a3d"];
        for (let i = 0; i < 70; i++) {
            const p = document.createElement("i");
            p.className = "confetti";
            p.style.background = cols[i % cols.length];
            document.body.appendChild(p);
            const ang = Math.random() * Math.PI * 2, v = 6 + Math.random() * 10;
            let vx = Math.cos(ang) * v, vy = Math.sin(ang) * v - 8, px = x, py = y, rot = Math.random() * 360, life = 0;
            const step = () => {
                life++; vy += 0.45; vx *= 0.98; px += vx; py += vy; rot += vx * 4;
                p.style.transform = `translate(${px}px,${py}px) rotate(${rot}deg)`;
                p.style.opacity = String(1 - life / 90);
                if (life < 90) requestAnimationFrame(step); else p.remove();
            };
            requestAnimationFrame(step);
            setTimeout(() => p.remove(), 2500); // safety net when rAF is throttled
        }
    }

    // ------------------------------------------------------------ animated numbers

    function countTo(el, target, { fmt = money, dur = 1100 } = {}) {
        const from = Number(el.dataset.val || 0);
        el.dataset.val = target;
        const t0 = performance.now();
        const tick = (now) => {
            const k = Math.min(1, (now - t0) / dur);
            const ease = 1 - Math.pow(1 - k, 4);
            el.textContent = fmt(from + (target - from) * ease);
            if (k < 1) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    }

    // ------------------------------------------------------------ router

    const VIEWS = ["dashboard", "employees", "add", "search", "slip", "rules"];

    function route() {
        const raw = decodeURIComponent(location.hash.slice(1));
        let [view, param] = raw.split("/");
        if (view === "edit") { view = "add"; }
        if (!VIEWS.includes(view)) view = "dashboard";

        $$(".view").forEach((v) => (v.hidden = v.id !== `view-${view}`));
        const section = $(`#view-${view}`);
        section.style.animation = "none"; void section.offsetWidth; section.style.animation = "";
        $("#pageTitle").textContent = section.dataset.title;
        document.title = `${section.dataset.title} · aana`;
        $$(".nav-item, .mobile-nav a").forEach((a) => a.classList.toggle("active", a.dataset.nav === view));
        moveGlider();
        scrollTo({ top: 0, behavior: "smooth" });

        if (view === "dashboard") renderDashboard();
        if (view === "employees") renderEmployees();
        if (view === "add") openForm(raw.startsWith("edit/") ? param : null);
        if (view === "search") { renderSuggest(); if (param) { $("#idSearch").value = param; doSearch(param); } else { setTimeout(() => $("#idSearch").focus(), 50); } }
        if (view === "slip") { if (param) { $("#slipEmp").value = param.toUpperCase(); generateSlip(); } }
        if (view === "rules") runCalc();
    }

    function moveGlider() {
        const active = $(".nav-item.active");
        const glider = $(".nav-glider");
        if (!active || !glider) return;
        glider.style.transform = `translateY(${active.offsetTop}px)`;
    }

    const go = (h) => { if (location.hash === `#${h}`) route(); else location.hash = h; };

    // ------------------------------------------------------------ dashboard

    function renderDashboard() {
        const s = state.stats;
        if (!s) return;
        const empty = s.count === 0;
        $("#emptyHero").hidden = !empty;
        $("#dashGrid").style.display = empty ? "none" : "";
        $(".marquee").hidden = empty;
        if (empty) return;

        const now = new Date();
        $("#periodChip").textContent = now.toLocaleDateString("en-IN", { month: "long", year: "numeric" });
        countTo($("#kNet"), s.totalNet);
        $("#kNetWords").textContent = `≈ ₹${compact(s.totalNet)} a month · ₹${compact(s.totalNet * 12)} a year`;
        countTo($("#kCount"), s.count, { fmt: (v) => Math.round(v) });
        $("#kDepts").textContent = s.departmentCount;
        countTo($("#kGross"), s.totalGross);
        countTo($("#kAvg"), s.averageNet);
        countTo($("#kDed"), s.totalDeductions);
        $("#kPf").textContent = "₹" + compact(s.totalPf);
        $("#kTax").textContent = "₹" + compact(s.totalTax);

        const allow = s.totalGross - s.totalBasic;
        const total = s.totalBasic + allow + s.totalDeductions || 1;
        const [b, a, d] = $$("#splitBar .seg");
        requestAnimationFrame(() => {
            b.style.width = (s.totalBasic / total) * 100 + "%";
            a.style.width = (allow / total) * 100 + "%";
            d.style.width = (s.totalDeductions / total) * 100 + "%";
        });
        $("#lgBasic").textContent = "₹" + compact(s.totalBasic);
        $("#lgAllow").textContent = "₹" + compact(allow);
        $("#lgDed").textContent = "₹" + compact(s.totalDeductions);

        renderDonut(s.departments);
        renderBars(s.departments);

        $("#topList").innerHTML = s.topEarners.map((e) => `
            <li data-id="${esc(e.id)}">
                ${avatar(e, "sm")}
                <span class="who"><b>${esc(e.name)}</b><span>${esc(e.designation)} · ${esc(e.department)}</span></span>
                <b class="mono">₹${money(e.net)}</b>
            </li>`).join("");
        $$("#topList li").forEach((li) => li.addEventListener("click", () => go(`search/${li.dataset.id}`)));

        countTo($("#band0"), s.taxBands.zero, { fmt: Math.round });
        countTo($("#band1"), s.taxBands.five, { fmt: Math.round });
        countTo($("#band2"), s.taxBands.ten, { fmt: Math.round });

        const items = state.employees.map((e) => `<span class="marquee-item">${esc(e.name)} <i>₹${compact(e.net)}</i> ✦</span>`).join("");
        $("#marquee").innerHTML = items + items;
    }

    function renderDonut(depts) {
        const svg = $("#donut");
        const total = depts.reduce((n, d) => n + d.count, 0);
        const r = 80, C = 2 * Math.PI * r, gap = depts.length > 1 ? 4 : 0;
        let offset = 0;
        svg.innerHTML = `<circle cx="100" cy="100" r="${r}" stroke="var(--line)" style="stroke-width:22"></circle>` +
            depts.map((d, i) => {
                const len = (d.count / total) * C;
                const seg = `<circle data-i="${i}" cx="100" cy="100" r="${r}" stroke="${CHART[i % CHART.length]}"
                    stroke-dasharray="0 ${C}" data-dash="${Math.max(len - gap, 1)} ${C}" stroke-dashoffset="${-offset}">
                    <title>${esc(d.name)}: ${d.count}</title></circle>`;
                offset += len;
                return seg;
            }).join("");
        requestAnimationFrame(() => requestAnimationFrame(() =>
            $$("circle[data-dash]", svg).forEach((c) => c.setAttribute("stroke-dasharray", c.dataset.dash))));
        countTo($("#donutTotal"), total, { fmt: Math.round });
        $("#donutLegend").innerHTML = depts.map((d, i) => `
            <li data-i="${i}"><i class="dot" style="background:${CHART[i % CHART.length]}"></i>${esc(d.name)}<b>${d.count}</b></li>`).join("");
        const hl = (i, on) => {
            const li = $(`#donutLegend li[data-i="${i}"]`); if (li) li.classList.toggle("hl", on);
            const c = $(`circle[data-i="${i}"]`, svg); if (c) c.style.strokeWidth = on ? 30 : "";
        };
        $$("[data-i]", svg.parentElement.parentElement).forEach((el) => {
            el.addEventListener("mouseenter", () => hl(el.dataset.i, true));
            el.addEventListener("mouseleave", () => hl(el.dataset.i, false));
        });
    }

    function renderBars(depts) {
        const max = Math.max(...depts.map((d) => d.net), 1);
        const sorted = [...depts].sort((a, b) => b.net - a.net);
        $("#deptBars").innerHTML = sorted.map((d) => `
            <div class="bar-row">
                <span title="${esc(d.name)}">${esc(d.name)}</span>
                <div class="bar-track"><div class="bar-fill" data-w="${(d.net / max) * 100}"></div></div>
                <b>₹${compact(d.net)}</b>
            </div>`).join("");
        requestAnimationFrame(() => requestAnimationFrame(() =>
            $$("#deptBars .bar-fill").forEach((b, i) => { b.style.width = b.dataset.w + "%"; b.style.backgroundPosition = `${i * 25}% 0`; })));
    }

    // ------------------------------------------------------------ employees

    function fillDeptOptions() {
        const depts = [...new Set(state.employees.map((e) => e.department))].sort();
        const sel = $("#deptFilter"), cur = sel.value;
        sel.innerHTML = `<option value="">All departments</option>` + depts.map((d) => `<option>${esc(d)}</option>`).join("");
        sel.value = depts.includes(cur) ? cur : "";
        $("#deptList").innerHTML = depts.map((d) => `<option value="${esc(d)}">`).join("");
    }

    function filtered() {
        const q = $("#filterInput").value.trim().toLowerCase();
        const dept = $("#deptFilter").value;
        const sort = $("#sortSelect").value;
        let list = state.employees.filter((e) =>
            (!dept || e.department === dept) &&
            (!q || [e.id, e.name, e.department, e.designation].some((v) => v.toLowerCase().includes(q))));
        const by = {
            id: (a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }),
            name: (a, b) => a.name.localeCompare(b.name),
            department: (a, b) => a.department.localeCompare(b.department) || a.name.localeCompare(b.name),
            "net-desc": (a, b) => b.net - a.net,
            "net-asc": (a, b) => a.net - b.net,
        };
        return list.sort(by[sort]);
    }

    function renderEmployees() {
        const list = filtered();
        $$(".seg-toggle button").forEach((b) => b.classList.toggle("active", b.dataset.layout === state.layout));
        const total = state.employees.length;
        $("#resultMeta").textContent = total ? `Showing ${list.length} of ${total} employee${total === 1 ? "" : "s"} · monthly net ₹${money(list.reduce((n, e) => n + e.net, 0))}` : "";
        $("#empEmpty").hidden = list.length > 0;
        if (!total) {
            $("#empEmpty").innerHTML = `<h3>No employees yet.</h3><p class="muted">Start by adding one.</p><br><button class="btn primary" data-go="add">+ Add employee</button>`;
        } else {
            $("#empEmpty").innerHTML = `<h3>Nothing matches.</h3><p class="muted">Try another filter, or add a new employee.</p>`;
        }
        const grid = state.layout === "grid";
        $("#empGrid").hidden = !grid || !list.length;
        $("#empTableWrap").hidden = grid || !list.length;

        if (grid) {
            $("#empGrid").innerHTML = list.map((e, i) => `
                <article class="emp-card glass tilt" style="${gradVars(e.id)};animation-delay:${Math.min(i, 12) * 40}ms" data-id="${esc(e.id)}">
                    <div class="emp-top">
                        ${avatar(e)}
                        <div><h4>${esc(e.name)}</h4><p>${esc(e.designation)}</p></div>
                        <span class="chip emp-id mono">${esc(e.id)}</span>
                    </div>
                    <span class="chip" style="align-self:flex-start">${esc(e.department)}</span>
                    <div class="emp-stats">
                        <div><span>Basic</span><b>₹${money(e.basicSalary)}</b></div>
                        <div class="net"><span>Net pay</span><b>₹${money(e.net)}</b></div>
                    </div>
                    <div class="emp-actions">
                        <button class="mini" data-act="slip">${ICON.slip}Slip</button>
                        <button class="mini" data-act="edit">${ICON.edit}Edit</button>
                        <button class="mini del" data-act="del" title="Delete" aria-label="Delete ${esc(e.name)}">${ICON.trash}</button>
                    </div>
                </article>`).join("");
            bindTilt($("#empGrid"));
        } else {
            $("#empTable").innerHTML = list.map((e) => `
                <tr data-id="${esc(e.id)}">
                    <td class="mono">${esc(e.id)}</td>
                    <td><div class="person">${avatar(e, "sm")}<div>${esc(e.name)}<small>${esc(e.designation)}</small></div></div></td>
                    <td>${esc(e.department)}</td>
                    <td class="num">${money2(e.basicSalary)}</td>
                    <td class="num">${money2(e.gross)}</td>
                    <td class="num">${money2(e.deductions)}</td>
                    <td class="num net">${money2(e.net)}</td>
                    <td><div class="acts">
                        <button class="mini" data-act="slip" title="Salary slip">${ICON.slip}</button>
                        <button class="mini" data-act="edit" title="Edit">${ICON.edit}</button>
                        <button class="mini del" data-act="del" title="Delete">${ICON.trash}</button>
                    </div></td>
                </tr>`).join("");
        }
    }

    async function onEmployeeAction(e) {
        const btn = e.target.closest("[data-act]");
        if (!btn) return;
        const id = btn.closest("[data-id]").dataset.id;
        const emp = state.employees.find((x) => x.id === id);
        if (btn.dataset.act === "slip") go(`slip/${id}`);
        if (btn.dataset.act === "edit") go(`edit/${id}`);
        if (btn.dataset.act === "del") await deleteEmployee(emp);
    }

    async function deleteEmployee(emp) {
        if (!emp) return;
        const ok = await confirmModal(`Remove ${emp.name}?`, `Employee ${emp.id} will be removed from the payroll and the CSV data file. This cannot be undone.`);
        if (!ok) return;
        try {
            await api(`/api/employees/${encodeURIComponent(emp.id)}`, { method: "DELETE" });
            await refresh();
            toast(`${emp.name} removed`);
            route();
        } catch (err) { toast(err.message, "err"); }
    }

    function exportCsv() {
        const list = filtered();
        if (!list.length) return toast("Nothing to export", "err");
        const cell = (v) => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
        const rows = [["ID", "Name", "Department", "Designation", "Basic", "Gross", "Deductions", "Net"],
            ...list.map((e) => [e.id, e.name, e.department, e.designation, e.basicSalary, e.gross, e.deductions, e.net])];
        download(`employees-${new Date().toISOString().slice(0, 10)}.csv`, "﻿" + rows.map((r) => r.map(cell).join(",")).join("\r\n"), "text/csv");
        toast(`Exported ${list.length} rows`);
    }

    function download(name, text, type = "text/plain") {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }

    // ------------------------------------------------------------ add / edit form

    function openForm(editId) {
        const form = $("#empForm");
        form.reset();
        $$(".field", form).forEach((f) => f.classList.remove("invalid"));
        $("#formError").textContent = "";
        const emp = editId ? state.employees.find((e) => e.id.toUpperCase() === editId.toUpperCase()) : null;
        state.editing = emp || null;
        $("#fId").disabled = !!emp;
        $("#formTitle").textContent = emp ? `Edit ${emp.name}` : "New employee";
        $("#formMode").textContent = emp ? "Update" : "Create";
        $("#submitBtn span").textContent = emp ? "Save changes" : "Save employee";
        if (emp) {
            $("#fId").value = emp.id; $("#fName").value = emp.name; $("#fDept").value = emp.department;
            $("#fDesig").value = emp.designation; $("#fBasic").value = emp.basicSalary;
        } else {
            $("#fId").value = suggestId();
            $("#fBasic").value = 40000;
        }
        syncRange();
        preview();
        setTimeout(() => $("#fName").focus(), 60);
    }

    function suggestId() {
        let max = 0;
        state.employees.forEach((e) => { const m = /^EMP(\d+)$/.exec(e.id); if (m) max = Math.max(max, +m[1]); });
        return "EMP" + String(max + 1).padStart(3, "0");
    }

    function syncRange() {
        const v = Number($("#fBasic").value) || 0;
        const r = $("#fRange");
        r.value = Math.min(Math.max(v, r.min), r.max);
        r.style.setProperty("--fill", ((r.value - r.min) / (r.max - r.min)) * 100 + "%");
    }

    const preview = debounce(async () => {
        const basic = Number($("#fBasic").value);
        if (!(basic > 0)) return paintPreview(null);
        try { paintPreview(await api("/api/calculate", { method: "POST", body: { basicSalary: basic } })); }
        catch { paintPreview(null); }
    }, 120);

    function paintPreview(p) {
        const z = p || { basic: 0, hra: 0, da: 0, ta: 0, gross: 0, pf: 0, tax: 0, taxRate: 0, deductions: 0, net: 0, annualNet: 0 };
        countTo($("#pvNet"), z.net, { dur: 600 });
        $("#pvAnnual").textContent = `₹${money(z.annualNet)} / year`;
        const map = { pvBasic: z.basic, pvHra: z.hra, pvDa: z.da, pvTa: z.ta, pvGross: z.gross, pvPf: z.pf, pvTax: z.tax, pvDed: z.deductions };
        Object.entries(map).forEach(([id, v]) => {
            const el = $("#" + id);
            const next = money2(v);
            if (el.textContent !== next) { el.textContent = next; el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash"); }
        });
        $("#pvTaxRate").textContent = Math.round(z.taxRate * 100) + "%";
        const keep = z.gross ? z.net / z.gross : 0;
        $("#pvKeep").textContent = Math.round(keep * 100) + "%";
        $("#pvRingFg").style.strokeDashoffset = String(314.16 * (1 - keep));
    }

    function validateForm() {
        const fields = [
            ["#fId", (v) => /^[A-Za-z0-9_-]{1,20}$/.test(v.trim()), "Employee ID: letters, digits, - or _ (max 20)"],
            ["#fName", (v) => v.trim().length > 0, "Name is required"],
            ["#fDept", (v) => v.trim().length > 0, "Department is required"],
            ["#fDesig", (v) => v.trim().length > 0, "Designation is required"],
            ["#fBasic", (v) => Number(v) > 0, "Basic salary must be greater than zero"],
        ];
        for (const [sel, ok, msg] of fields) {
            const input = $(sel);
            const field = input.closest(".field");
            field.classList.remove("invalid");
            if (!ok(input.value)) {
                void field.offsetWidth;
                field.classList.add("invalid");
                input.focus();
                $("#formError").textContent = msg;
                return false;
            }
        }
        if (!state.editing && state.employees.some((e) => e.id === $("#fId").value.trim().toUpperCase())) {
            $("#fId").closest(".field").classList.add("invalid");
            $("#formError").textContent = "That employee ID is already taken";
            return false;
        }
        $("#formError").textContent = "";
        return true;
    }

    async function submitForm(ev) {
        ev.preventDefault();
        if (!validateForm()) return;
        const body = {
            id: $("#fId").value.trim(),
            name: $("#fName").value, department: $("#fDept").value,
            designation: $("#fDesig").value, basicSalary: Number($("#fBasic").value),
        };
        const btn = $("#submitBtn");
        btn.disabled = true;
        try {
            const editing = state.editing;
            const saved = editing
                ? await api(`/api/employees/${encodeURIComponent(editing.id)}`, { method: "PUT", body })
                : await api("/api/employees", { method: "POST", body });
            await refresh();
            const r = btn.getBoundingClientRect();
            confetti(r.left + r.width / 2, r.top);
            toast(editing ? `${saved.name} updated` : `${saved.name} added · net ₹${money(saved.net)}`);
            if (editing) go("employees"); else openForm(null);
        } catch (err) {
            $("#formError").textContent = err.message;
            toast(err.message, "err");
        } finally {
            btn.disabled = false;
        }
    }

    // ------------------------------------------------------------ search by ID

    function renderSuggest() {
        const ids = state.employees.slice(0, 8).map((e) => e.id);
        $("#idSuggest").innerHTML = ids.length ? `<span class="tiny muted" style="align-self:center">Try:</span>` + ids.map((id) => `<button type="button">${esc(id)}</button>`).join("") : "";
    }

    async function doSearch(id) {
        id = id.trim();
        const out = $("#searchResult");
        if (!id) { out.innerHTML = ""; return; }
        try {
            const [e, slip] = await Promise.all([
                api(`/api/employees/${encodeURIComponent(id)}`),
                api(`/api/slip/${encodeURIComponent(id)}`),
            ]);
            const p = slip.pay;
            out.innerHTML = `
                <div class="profile" style="${gradVars(e.id)}">
                    <article class="card glass profile-id">
                        ${avatar(e, "xl")}
                        <span class="chip mono">${esc(e.id)}</span>
                        <h3>${esc(e.name)}</h3>
                        <p class="muted" style="margin:0">${esc(e.designation)}<br>${esc(e.department)}</p>
                        <div class="row gap">
                            <button class="btn primary sm" data-go="slip/${esc(e.id)}">${ICON.slip} Salary slip</button>
                            <button class="btn ghost sm" data-go="edit/${esc(e.id)}">Edit</button>
                        </div>
                    </article>
                    <div class="profile-body">
                        <div class="stat-strip">
                            <div><span>Gross / month</span><b>₹${money(p.gross)}</b></div>
                            <div><span>Deductions</span><b>₹${money(p.deductions)}</b></div>
                            <div><span>Net / month</span><b>₹${money(p.net)}</b></div>
                        </div>
                        <article class="card glass">
                            <div class="card-head"><h3>Pay breakdown</h3><span class="chip">${esc(slip.period)}</span></div>
                            ${breakdownBars(p)}
                            <p class="tiny muted" style="margin:14px 0 0">${esc(p.netInWords)}</p>
                        </article>
                    </div>
                </div>`;
        } catch (err) {
            out.innerHTML = `
                <div class="card glass not-found">
                    <div class="big-code grad">404</div>
                    <h3>No employee with ID “${esc(id.toUpperCase())}”</h3>
                    <p class="muted">IDs are case-insensitive. Check the spelling, or add this person.</p>
                    <button class="btn primary sm" data-go="add">+ Add employee</button>
                </div>`;
        }
    }

    function breakdownBars(p) {
        const rows = [
            ["Basic", p.basic, "var(--violet)"], ["HRA", p.hra, "var(--cyan)"], ["DA", p.da, "var(--cyan)"], ["TA", p.ta, "var(--cyan)"],
            ["Provident Fund", -p.pf, "var(--pink)"], [`Income tax (${Math.round(p.taxRate * 100)}%)`, -p.tax, "var(--pink)"],
        ];
        const max = p.gross || 1;
        setTimeout(() => $$(".bd-fill").forEach((b) => (b.style.width = b.dataset.w + "%")), 60);
        return `<div class="bars">` + rows.map(([l, v, c]) => `
            <div class="bar-row"><span>${l}</span>
                <div class="bar-track"><div class="bar-fill bd-fill" data-w="${(Math.abs(v) / max) * 100}" style="background:${c}"></div></div>
                <b>${v < 0 ? "−" : ""}₹${money(Math.abs(v))}</b></div>`).join("") + `</div>`;
    }

    // ------------------------------------------------------------ salary slip

    function fillSlipOptions() {
        const sel = $("#slipEmp"), cur = sel.value;
        sel.innerHTML = `<option value="">Select an employee…</option>` +
            state.employees.map((e) => `<option value="${esc(e.id)}">${esc(e.id)} — ${esc(e.name)}</option>`).join("");
        if (state.employees.some((e) => e.id === cur)) sel.value = cur;
    }

    async function generateSlip() {
        const id = $("#slipEmp").value;
        if (!id) return toast("Choose an employee first", "err");
        try {
            const s = await api(`/api/slip/${encodeURIComponent(id)}?month=${encodeURIComponent($("#slipMonth").value)}`);
            state.currentSlip = s;
            renderSlip(s);
            $("#slipPrint").disabled = $("#slipDownload").disabled = false;
            if (location.hash !== `#slip/${id}`) history.replaceState(null, "", `#slip/${id}`);
        } catch (err) { toast(err.message, "err"); }
    }

    function renderSlip(s) {
        const e = s.employee, p = s.pay;
        $("#slipStage").innerHTML = `
            <article class="slip" id="slipDoc">
                <header class="slip-head">
                    <div class="slip-brand">
                        <span class="brand-mark"><svg viewBox="0 0 64 64"><circle cx="29" cy="35" r="11"/><path d="M40 22v24"/></svg></span>
                        <div><h2>aana<span style="color:#c6ff3d">.</span></h2><p>Employee Management System</p></div>
                    </div>
                    <div class="slip-meta">
                        <p class="slip-title">Salary Slip</p>
                        <p>${esc(s.period)}</p>
                        <p>${esc(s.slipNo)}</p>
                    </div>
                </header>
                <div class="slip-body">
                    <div class="slip-info">
                        <div><span>Employee ID</span><b>${esc(e.id)}</b></div>
                        <div><span>Name</span><b>${esc(e.name)}</b></div>
                        <div><span>Department</span><b>${esc(e.department)}</b></div>
                        <div><span>Designation</span><b>${esc(e.designation)}</b></div>
                        <div><span>Pay period</span><b>${esc(s.period)}</b></div>
                        <div><span>Pay days</span><b>${s.payDays}</b></div>
                        <div><span>Issued on</span><b>${esc(s.issuedOn)}</b></div>
                        <div><span>Currency</span><b>INR (₹)</b></div>
                    </div>
                    <div class="slip-cols">
                        <table class="slip-table">
                            <caption>Earnings</caption>
                            <tr><td>Basic salary</td><td>${money2(p.basic)}</td></tr>
                            <tr><td>House rent allowance <small>20%</small></td><td>${money2(p.hra)}</td></tr>
                            <tr><td>Dearness allowance <small>10%</small></td><td>${money2(p.da)}</td></tr>
                            <tr><td>Travel allowance <small>5%</small></td><td>${money2(p.ta)}</td></tr>
                            <tr class="tot"><td>Gross earnings</td><td>${money2(p.gross)}</td></tr>
                        </table>
                        <table class="slip-table">
                            <caption>Deductions</caption>
                            <tr><td>Provident fund <small>12% of basic</small></td><td>${money2(p.pf)}</td></tr>
                            <tr><td>Income tax <small>${Math.round(p.taxRate * 100)}% of gross</small></td><td>${money2(p.tax)}</td></tr>
                            <tr><td>&nbsp;</td><td></td></tr>
                            <tr><td>&nbsp;</td><td></td></tr>
                            <tr class="tot"><td>Total deductions</td><td>${money2(p.deductions)}</td></tr>
                        </table>
                    </div>
                    <div class="slip-net">
                        <div>
                            <span>Net salary payable</span>
                            <p class="slip-words">${esc(p.netInWords)}</p>
                        </div>
                        <div class="amount">₹${money2(p.net)}</div>
                    </div>
                    <footer class="slip-foot">
                        <p>This is a computer-generated salary slip.<br>Rates are demonstration values for this project.</p>
                        <div class="stamp">PAID<br>${esc(s.month)}</div>
                        <div class="sign"><div class="sig">Payroll Desk</div><p>Authorised signatory</p></div>
                    </footer>
                </div>
            </article>`;
    }

    function slipText(s) {
        const e = s.employee, p = s.pay, W = 46;
        const line = "=".repeat(W), dash = "-".repeat(W);
        const row = (l, v) => l.padEnd(W - 16) + money2(v).padStart(16);
        return [
            line, "SALARY SLIP".padStart((W + 11) / 2), `${s.period}  ·  ${s.slipNo}`.padStart((W + `${s.period}  ·  ${s.slipNo}`.length) / 2), line,
            `Employee ID : ${e.id}`, `Name        : ${e.name}`, `Department  : ${e.department}`, `Designation : ${e.designation}`, `Pay days    : ${s.payDays}`,
            dash, "EARNINGS", row("  Basic salary", p.basic), row("  HRA (20%)", p.hra), row("  DA (10%)", p.da), row("  TA (5%)", p.ta), row("  Gross salary", p.gross),
            dash, "DEDUCTIONS", row("  Provident fund (12%)", p.pf), row(`  Income tax (${Math.round(p.taxRate * 100)}%)`, p.tax), row("  Total deductions", p.deductions),
            line, row("NET SALARY", p.net), p.netInWords, line, "",
        ].join("\r\n");
    }

    // ------------------------------------------------------------ rules calculator

    const runCalc = debounce(async () => {
        const v = Number($("#calcInput").value);
        if (!(v > 0)) { $("#calcOut").innerHTML = `<p class="muted tiny">Enter a positive amount.</p>`; return; }
        try {
            const p = await api("/api/calculate", { method: "POST", body: { basicSalary: v } });
            $("#calcOut").innerHTML = breakdownBars(p) +
                `<div class="ledger"><div class="ledger-row total"><span>Net salary</span><b class="mono">₹${money2(p.net)}</b></div></div>
                 <p class="tiny muted" style="margin:6px 0 0">${esc(p.netInWords)}</p>`;
        } catch (err) { $("#calcOut").innerHTML = `<p class="tiny" style="color:var(--red)">${esc(err.message)}</p>`; }
    }, 150);

    // ------------------------------------------------------------ command palette

    let cmdItems = [], cmdIndex = 0;

    function openPalette() {
        $("#cmdOverlay").hidden = false;
        $("#cmdInput").value = "";
        renderPalette();
        setTimeout(() => $("#cmdInput").focus(), 20);
    }
    const closePalette = () => ($("#cmdOverlay").hidden = true);

    function renderPalette() {
        const q = $("#cmdInput").value.trim().toLowerCase();
        const commands = [
            { label: "Go to Dashboard", hint: "view", run: () => go("dashboard") },
            { label: "Add new employee", hint: "create", run: () => go("add") },
            { label: "Browse employees", hint: "view", run: () => go("employees") },
            { label: "Generate salary slip", hint: "slip", run: () => go("slip") },
            { label: "Search by ID", hint: "search", run: () => go("search") },
            { label: "Salary rules & calculator", hint: "view", run: () => go("rules") },
            { label: "Toggle light / dark theme", hint: "theme", run: toggleTheme },
        ].filter((c) => !q || c.label.toLowerCase().includes(q));
        const people = state.employees.filter((e) => !q || e.id.toLowerCase().includes(q) || e.name.toLowerCase().includes(q)).slice(0, 7)
            .map((e) => ({ emp: e, label: e.name, hint: e.id, run: () => go(`search/${e.id}`) }));
        cmdItems = [...people, ...commands];
        cmdIndex = 0;
        let html = "";
        if (people.length) html += `<li class="group">Employees</li>` + people.map((p, i) => item(p, i)).join("");
        if (commands.length) html += `<li class="group">Commands</li>` + commands.map((c, i) => item(c, i + people.length)).join("");
        if (!cmdItems.length) html = `<li class="group">No results for “${esc(q)}”</li>`;
        $("#cmdList").innerHTML = html;
        highlight();
        function item(it, i) {
            const ico = it.emp ? avatar(it.emp, "sm") : `<span class="cmd-ico">${ICON.go}</span>`;
            return `<li data-k="${i}">${ico}<span>${esc(it.label)}${it.emp ? `<br><span class="tiny muted">${esc(it.emp.designation)} · ₹${money(it.emp.net)}</span>` : ""}</span><small>${esc(it.hint)}</small></li>`;
        }
    }
    function highlight() {
        $$("#cmdList li[data-k]").forEach((li) => li.classList.toggle("active", +li.dataset.k === cmdIndex));
        const a = $("#cmdList li.active"); if (a) a.scrollIntoView({ block: "nearest" });
    }

    // ------------------------------------------------------------ chrome: theme, clock, spotlight, tilt

    function toggleTheme() {
        const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
        document.documentElement.dataset.theme = next;
        localStorage.setItem("ems.theme", next);
    }

    function tickClock() {
        const d = new Date();
        $("#clock").textContent = d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
        const h = d.getHours();
        $("#greeting").textContent = (h < 5 ? "Burning the midnight oil" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening") +
            " · " + d.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "short" });
    }

    function bindTilt(root = document) {
        if (matchMedia("(hover: none), (prefers-reduced-motion: reduce)").matches) return;
        $$(".tilt", root).forEach((el) => {
            if (el.dataset.tilt) return;
            el.dataset.tilt = "1";
            el.addEventListener("mousemove", (e) => {
                const r = el.getBoundingClientRect();
                const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
                el.style.transform = `perspective(900px) rotateX(${-y * 6}deg) rotateY(${x * 8}deg) translateY(-3px)`;
            });
            el.addEventListener("mouseleave", () => (el.style.transform = ""));
        });
    }

    async function checkHealth() {
        const pill = $("#serverPill");
        try {
            const h = await api("/api/health");
            pill.className = "server-pill ok";
            $("#serverText").textContent = h.readOnly ? "Read-only data" : `Java ${h.java.split(".")[0]} · online`;
            $("#dataFile").textContent = h.dataFile;
            if (h.readOnly) toast("Data file could not be read — changes disabled: " + h.loadError, "err");
            return true;
        } catch {
            pill.className = "server-pill err";
            $("#serverText").textContent = "Server offline";
            return false;
        }
    }

    // ------------------------------------------------------------ wiring

    function wire() {
        document.addEventListener("mousemove", (e) => {
            document.documentElement.style.setProperty("--mx", e.clientX + "px");
            document.documentElement.style.setProperty("--my", e.clientY + "px");
        });
        document.addEventListener("click", (e) => {
            const g = e.target.closest("[data-go]");
            if (g) { e.preventDefault(); go(g.dataset.go); }
        });
        addEventListener("hashchange", route);
        addEventListener("resize", moveGlider);

        $("#themeToggle").addEventListener("click", toggleTheme);
        $("#seedBtn").addEventListener("click", async () => {
            try {
                const r = await api("/api/demo", { method: "POST" });
                await refresh();
                confetti();
                toast(`Loaded ${r.added} sample employees`);
                route();
            } catch (err) { toast(err.message, "err"); }
        });

        // employees
        $("#filterInput").addEventListener("input", debounce(renderEmployees, 80));
        $("#deptFilter").addEventListener("change", renderEmployees);
        $("#sortSelect").addEventListener("change", renderEmployees);
        $$(".seg-toggle button").forEach((b) => b.addEventListener("click", () => {
            state.layout = b.dataset.layout; localStorage.setItem("ems.layout", state.layout); renderEmployees();
        }));
        $("#empGrid").addEventListener("click", onEmployeeAction);
        $("#empTable").addEventListener("click", onEmployeeAction);
        $("#exportCsv").addEventListener("click", exportCsv);

        // form
        $("#empForm").addEventListener("submit", submitForm);
        $("#resetBtn").addEventListener("click", () => (state.editing ? go("employees") : openForm(null)));
        $("#fBasic").addEventListener("input", () => { syncRange(); preview(); });
        $("#fRange").addEventListener("input", (e) => { $("#fBasic").value = e.target.value; syncRange(); preview(); });
        $$("#quickAmounts button").forEach((b) => b.addEventListener("click", () => { $("#fBasic").value = b.dataset.amt; syncRange(); preview(); }));
        $("#fId").addEventListener("input", (e) => { e.target.value = e.target.value.toUpperCase(); });
        $$("#empForm input").forEach((i) => i.addEventListener("input", () => i.closest(".field")?.classList.remove("invalid")));

        // search
        $("#idSearchForm").addEventListener("submit", (e) => { e.preventDefault(); const v = $("#idSearch").value.trim(); if (v) go(`search/${v.toUpperCase()}`); });
        $("#idSuggest").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) go(`search/${b.textContent}`); });

        // slip
        const now = new Date();
        $("#slipMonth").value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
        $("#slipGo").addEventListener("click", generateSlip);
        $("#slipEmp").addEventListener("change", generateSlip);
        $("#slipMonth").addEventListener("change", () => $("#slipEmp").value && generateSlip());
        $("#slipPrint").addEventListener("click", () => print());
        $("#slipDownload").addEventListener("click", () => {
            const s = state.currentSlip; if (!s) return;
            download(`${s.slipNo}.txt`, slipText(s));
            toast("Slip downloaded");
        });

        // rules
        $("#calcInput").addEventListener("input", runCalc);

        // palette
        $("#cmdTrigger").addEventListener("click", openPalette);
        $("#cmdInput").addEventListener("input", renderPalette);
        $("#cmdOverlay").addEventListener("click", (e) => { if (e.target.id === "cmdOverlay") closePalette(); });
        $("#cmdList").addEventListener("click", (e) => {
            const li = e.target.closest("li[data-k]"); if (!li) return;
            closePalette(); cmdItems[+li.dataset.k].run();
        });
        document.addEventListener("keydown", (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); $("#cmdOverlay").hidden ? openPalette() : closePalette(); return; }
            if ($("#cmdOverlay").hidden) {
                if (e.key === "/" && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) { e.preventDefault(); openPalette(); }
                return;
            }
            if (e.key === "Escape") closePalette();
            if (e.key === "ArrowDown") { e.preventDefault(); cmdIndex = Math.min(cmdIndex + 1, cmdItems.length - 1); highlight(); }
            if (e.key === "ArrowUp") { e.preventDefault(); cmdIndex = Math.max(cmdIndex - 1, 0); highlight(); }
            if (e.key === "Enter" && cmdItems[cmdIndex]) { e.preventDefault(); closePalette(); cmdItems[cmdIndex].run(); }
        });
    }

    async function init() {
        const theme = localStorage.getItem("ems.theme");
        if (theme) document.documentElement.dataset.theme = theme;
        wire();
        tickClock();
        setInterval(tickClock, 1000);
        bindTilt();
        if (!(await checkHealth())) {
            toast("Can't reach the Java server. Start it with: java -cp build ems.Main", "err");
            route();
            return;
        }
        try { await refresh(); } catch (err) { toast(err.message, "err"); }
        route();
        setInterval(checkHealth, 15000);
    }

    init();
})();
