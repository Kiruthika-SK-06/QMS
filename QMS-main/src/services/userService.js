// Frontend service for User Management (MongoDB via Express API)
import { parseErrorResponse } from "../utils/apiError";

const API_BASE = "/api/users";

const getHeaders = (token) => {
  const activeToken = token || localStorage.getItem("qms_token");
  return {
    "Content-Type": "application/json",
    ...(activeToken ? { Authorization: `Bearer ${activeToken}` } : {})
  };
};

export const userService = {
  async fetchUsers(token) {
    const res = await fetch(API_BASE, {
      headers: getHeaders(token)
    });
    if (!res.ok) throw await parseErrorResponse(res, "Failed to load users from database");
    const data = await res.json().catch(() => ({}));
    return data.users || [];
  },

  async getUser(id, token) {
    const res = await fetch(`${API_BASE}/${id}`, {
      headers: getHeaders(token)
    });
    if (!res.ok) throw await parseErrorResponse(res, "Failed to load user details");
    const data = await res.json().catch(() => ({}));
    return data.user;
  },

  async createUser(userData, token) {
    const res = await fetch(API_BASE, {
      method: "POST",
      headers: getHeaders(token),
      body: JSON.stringify(userData)
    });
    if (!res.ok) throw await parseErrorResponse(res, "Failed to invite user");
    return await res.json().catch(() => ({}));
  },

  async updateUser(id, userData, token) {
    const res = await fetch(`${API_BASE}/${id}`, {
      method: "PUT",
      headers: getHeaders(token),
      body: JSON.stringify(userData)
    });
    if (!res.ok) throw await parseErrorResponse(res, "Failed to update user");
    const data = await res.json().catch(() => ({}));
    return data.user;
  },

  async toggleUserStatus(id, token) {
    const res = await fetch(`${API_BASE}/${id}/status`, {
      method: "PATCH",
      headers: getHeaders(token)
    });
    if (!res.ok) throw await parseErrorResponse(res, "Failed to update user status");
    const data = await res.json().catch(() => ({}));
    return data.user;
  },

  async deleteUser(id, token) {
    const res = await fetch(`${API_BASE}/${id}`, {
      method: "DELETE",
      headers: getHeaders(token)
    });
    if (!res.ok) throw await parseErrorResponse(res, "Failed to delete user");
    return true;
  }
};

export default userService;
