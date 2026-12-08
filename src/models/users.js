import db from "./db.js";
import bcrypt from "bcrypt";

const createUser = async (name, email, passwordHash) => {
  const default_role = "user";
  const query = `
        INSERT INTO users (name, email, password_hash, role_id) 
        VALUES ($1, $2, $3, (SELECT role_id FROM roles WHERE role_name = $4)) 
        RETURNING user_id
    `;
  const queryParams = [name, email, passwordHash, default_role];

  const result = await db.query(query, queryParams);

  if (result.rows.length === 0) {
    throw new Error("Failed to create user");
  }

  if (process.env.ENABLE_SQL_LOGGING === "true") {
    console.log("Created new user with ID:", result.rows[0].user_id);
  }

  return result.rows[0].user_id;
};

const findUserByEmail = async (email) => {
  const query = `
        SELECT u.user_id, u.name, u.email, u.password_hash, r.role_name
        FROM users u
        JOIN roles r ON u.role_id = r.role_id
        WHERE u.email = $1`;

  const queryParams = [email];

  const result = await db.query(query, queryParams);

  if (result.rows.length === 0) {
    return null;
  }
  return result.rows[0];
};

const verifyPassword = async (password, password_hash) => {
  return bcrypt.compare(password, password_hash);
};

const authenticateUser = async (email, password) => {
  const user = await findUserByEmail(email);

  if (!user) return null;
  if (!(await verifyPassword(password, user.password_hash))) {
    return null;
  }

  delete user.password_hash;
  return user;
};

const getAllUsers = async () => {
  const query = `
    SELECT
    users.user_id,
    users.name,
    users.email,
    users.role_id,
    roles.role_name
    FROM users
    INNER JOIN roles ON roles.role_id = users.role_id`;

  const results = await db.query(query);

  return results.rows;
};

const assignVolunteerToProject = async (projectId, userId) => {
  const query = `
    INSERT INTO project_volunteers (project_id, user_id)
    VALUES ($1, $2)
    ON CONFLICT (project_id, user_id) DO NOTHING;
    `;

  const result = await db.query(query, [projectId, userId]);
  return result.rowCount > 0;
};

const deleteProjectFromUser = async (projectId, userId) => {
  const query = `
    DELETE FROM project_volunteers
    WHERE project_id = $1 AND user_id = $2`;

  const result = await db.query(query, [projectId, userId]);
  return result.rowCount > 0;
};

const getprojectVolunteersByUserId = async (userId) => {
  const query = `
    SELECT p.project_id, p.p_title, p.p_description, p.p_location, p.p_date
    FROM projects p
    INNER JOIN project_volunteers pv
      ON pv.project_id = p.project_id
    WHERE pv.user_id = $1
    ORDER BY p.p_date, p.p_title;
  `;

  const result = await db.query(query, [userId]);

  return result.rows;
};

const isVolunteer = async (projectId, userId) => {
  const query = `
    SELECT EXISTS (
      SELECT 1
      FROM project_volunteers
      WHERE user_id = $1 AND project_id = $2
    ) AS is_volunteer;
  `;

  const result = await db.query(query, [userId, projectId]);
  return result.rows[0].is_volunteer;
};

export {
  createUser,
  authenticateUser,
  getAllUsers,
  assignVolunteerToProject,
  deleteProjectFromUser,
  getprojectVolunteersByUserId,
  isVolunteer,
};
