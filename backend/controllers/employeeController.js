import { Employee } from "../models/Employee.js";
import { Task } from "../models/Task.js";
import { requireDbConnection } from "../config/db.js";
import {
  generateEmployeeId,
  generateEmployeeCode,
  advanceCounterAboveExplicitId,
  isDuplicateKeyError,
  acquireUniqueClaim,
  releaseUniqueClaim
} from "../utils/idGenerator.js";

// Dynamic enrichment of task counts strictly from MongoDB
const enrichEmployees = async (list) => {
  const allTasks = await Task.find({}).lean();

  return list.map((emp) => {
    const empName = (emp.name || "").toLowerCase();
    const empTasks = allTasks.filter(
      (t) =>
        (t.employee && empName && t.employee.toLowerCase().includes(empName)) ||
        (t.assignedTo && empName && t.assignedTo.toLowerCase().includes(empName))
    );
    const completed = empTasks.filter((t) => t.status === "Completed").length;
    const pending = empTasks.filter((t) => t.status !== "Completed").length;
    return {
      ...emp,
      assigned: empTasks.length || emp.assigned || 0,
      completed: completed || emp.completed || 0,
      pending: pending || emp.pending || 0
    };
  });
};

// GET /api/employees
export const getAllEmployees = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot fetch employees.")) return;

    const dbEmps = await Employee.find({}).lean();
    const enriched = await enrichEmployees(dbEmps);
    res.json({
      success: true,
      count: enriched.length,
      employees: enriched
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/employees/:id
export const getEmployeeById = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot fetch employee.")) return;

    const emp = await Employee.findOne({ $or: [{ id: req.params.id }, { employeeId: req.params.id }] }).lean();
    if (!emp) return res.status(404).json({ success: false, message: "Employee not found" });

    res.json({ success: true, employee: emp });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/employees
export const createEmployee = async (req, res) => {
  try {
    const { id: requestedId, name, email, role, department, designation, employeeId, phone, process } = req.body;
    if (!name || !email) {
      return res.status(400).json({ success: false, message: "Name and email are required" });
    }

    if (!requireDbConnection(res, "Database connection unavailable. Cannot create employee.")) return;

    const explicitId = typeof requestedId === "string" ? requestedId.trim() : "";
    const explicitEmpCode = typeof employeeId === "string" ? employeeId.trim().toUpperCase() : "";

    if (explicitId) {
      const existsInDb = await Employee.exists({ id: explicitId });
      if (existsInDb) {
        return res.status(409).json({ success: false, message: `Employee with ID '${explicitId}' already exists.` });
      }
    }
    if (explicitEmpCode) {
      const codeExists = await Employee.exists({ employeeId: explicitEmpCode });
      if (codeExists) {
        return res.status(409).json({ success: false, message: `Employee code '${explicitEmpCode}' already exists.` });
      }
    }

    const empId = explicitId || (await generateEmployeeId());
    const empCode = explicitEmpCode || (await generateEmployeeCode());

    let codeLockAcquired = false;
    let newEmp;
    try {
      codeLockAcquired = await acquireUniqueClaim("EMP_CODE", empCode);

      const lockedCodeExists = await Employee.exists({ employeeId: empCode });
      if (lockedCodeExists) {
        return res.status(409).json({ success: false, message: `Employee code '${empCode}' already exists.` });
      }

      const newEmpData = {
        id: empId,
        name: name.trim(),
        email: email.trim().toLowerCase(),
        role: role || "employee",
        department: department || "Operations",
        designation: designation || "Staff",
        employeeId: empCode,
        phone: phone || "",
        process: process || "General Operations",
        status: "Active",
        joinDate: new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }),
        assigned: 0,
        completed: 0,
        pending: 0
      };

      newEmp = await Employee.create(newEmpData);
      if (explicitId) {
        await advanceCounterAboveExplicitId("EMP", explicitId, Employee, { regex: /^EMP-(\d+)$/ });
      }
      if (explicitEmpCode) {
        await advanceCounterAboveExplicitId("CDAC", explicitEmpCode, Employee, { field: "employeeId", regex: /^CDAC-(\d+)$/ });
      }
    } finally {
      if (codeLockAcquired) {
        await releaseUniqueClaim("EMP_CODE", empCode);
      }
    }

    res.status(201).json({ success: true, employee: newEmp });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      return res.status(409).json({ success: false, message: "Employee ID already exists." });
    }
    const code = error.statusCode || (error.name === "ValidationError" ? 400 : 500);
    res.status(code).json({ success: false, message: error.message });
  }
};

export default {
  getAllEmployees,
  getEmployeeById,
  createEmployee
};
