import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import {
  User,
  Document,
  Task,
  Process,
  MRM,
  Audit,
  ExternalAudit,
  Notification,
  Employee,
  Activity
} from "../models/index.js";

import { dummyUsers } from "../data/users.js";
import { documentsData } from "../data/documents.js";
import { tasksData } from "../data/tasks.js";
import { processesData } from "../data/processes.js";
import { mrmData } from "../data/mrm.js";
import { auditData } from "../data/audits.js";
import { externalAuditData } from "../data/externalAudit.js";
import { notificationsData } from "../data/notifications.js";
import { employeesData } from "../data/employees.js";
import { activitiesData } from "../data/activities.js";

/**
 * Seeds initial QMS collections in MongoDB ONLY when empty, never mutating
 * populated collections or maintaining runtime in-memory array caches.
 */
export const seedDatabase = async () => {
  if (mongoose.connection.readyState !== 1) {
    return false;
  }

  try {
    // 1. Seed Users only if missing
    const userCount = await User.countDocuments();
    if (userCount === 0 && Array.isArray(dummyUsers)) {
      const usersToInsert = await Promise.all(
        dummyUsers.map(async (u) => {
          const hashedPassword = await bcrypt.hash(u.password || "1234", 10);
          return {
            ...u,
            password: hashedPassword,
            status: "Active",
            emailVerified: true
          };
        })
      );
      await User.insertMany(usersToInsert);
      console.log(`✅ Seeded ${usersToInsert.length} controlled users with bcrypt hashed passwords into MongoDB`);
    } else {
      for (const u of dummyUsers) {
        const existing = await User.findOne({
          $or: [{ email: u.email }, { username: u.username }]
        });
        if (!existing) {
          const hashedPassword = await bcrypt.hash(u.password || "1234", 10);
          await User.create({
            ...u,
            password: hashedPassword,
            status: "Active",
            emailVerified: true
          });
          console.log(`✅ Seeded missing user ${u.name} (${u.email}) into MongoDB`);
        } else if (!existing.password) {
          existing.password = await bcrypt.hash(u.password || "1234", 10);
          existing.status = "Active";
          existing.emailVerified = true;
          await existing.save();
        }
      }
    }

    // 2. Seed each collection strictly if empty
    const collections = [
      [Document, documentsData, "documents"],
      [Task, tasksData, "tasks"],
      [Process, processesData, "processes"],
      [MRM, mrmData, "MRM records"],
      [Audit, auditData, "internal audit records"],
      [ExternalAudit, externalAuditData, "external audit records"],
      [Notification, notificationsData, "notifications"],
      [Employee, employeesData, "employees"],
      [Activity, activitiesData, "activities"]
    ];

    for (const [Model, seedRows, label] of collections) {
      if ((await Model.countDocuments()) === 0 && Array.isArray(seedRows) && seedRows.length > 0) {
        await Model.insertMany(seedRows);
        console.log(`✅ Seeded ${seedRows.length} ${label} into MongoDB`);
      }
    }

    return true;
  } catch (error) {
    console.error("Database seeding notice:", error.message);
    return false;
  }
};
