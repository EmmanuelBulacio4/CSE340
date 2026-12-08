import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import express from "express";
import ejs from "ejs";
import db from "../src/models/db.js";
import {
  assignVolunteerToProject,
  getprojectVolunteersByUserId,
} from "../src/models/users.js";
import { showDashboard } from "../src/controllers/users.js";
import router from "../src/routes.js";

const createTestServer = async (t) => {
  const app = express();
  app.use((req, res, next) => {
    const userId = req.get("x-test-user-id");
    req.session = userId
      ? {
          user: {
            user_id: Number(userId),
            name: "Test User",
            email: "test@example.com",
            role_name: "user",
          },
        }
      : {};
    req.flash = () => {};
    res.locals.user = req.session.user || null;
    next();
  });
  app.use(router);
  app.use((error, req, res, next) => {
    res.status(error.status || 500).send(error.message);
  });

  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  return `http://127.0.0.1:${server.address().port}`;
};

const renderView = (filename, locals) =>
  ejs.renderFile(
    fileURLToPath(new URL(`../src/views/${filename}`, import.meta.url)),
    {
    title: "Test page",
    user: null,
    isLoggedIn: false,
    NODE_ENV: "test",
    flash: () => ({}),
    ...locals,
    }
  );

test("signup and removal routes redirect users who are not logged in", async (t) => {
  const baseUrl = await createTestServer(t);
  const paths = [
    ["/project/42/volunteer", "POST"],
    ["/project/42/unvolunteer", "POST"],
    ["/dashboard/project/42/remove-volunteer", "POST"],
    ["/dashboard", "GET"],
  ];

  for (const [path, method] of paths) {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      redirect: "manual",
    });

    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), "/login");
  }
});

test("signup uses the logged-in user and redirects to the project", async (t) => {
  const queries = [];
  t.mock.method(db, "query", async (query, params) => {
    queries.push({ query, params });
    if (query.includes("FROM projects prj")) {
      return { rows: [{ project_id: 42 }], rowCount: 1 };
    }
    if (query.includes("INSERT INTO project_volunteers")) {
      return { rows: [], rowCount: 1 };
    }
    throw new Error("Unexpected database query");
  });

  const baseUrl = await createTestServer(t);
  const response = await fetch(`${baseUrl}/project/42/volunteer`, {
    method: "POST",
    headers: { "x-test-user-id": "17" },
    redirect: "manual",
  });

  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), "/project/42");
  assert.deepEqual(queries[1].params, [42, 17]);
});

test("project and dashboard removal routes delete only the logged-in user's signup", async (t) => {
  const deleteCalls = [];
  t.mock.method(db, "query", async (query, params) => {
    if (query.includes("FROM projects prj")) {
      return { rows: [{ project_id: 42 }], rowCount: 1 };
    }
    if (query.includes("DELETE FROM project_volunteers")) {
      deleteCalls.push(params);
      return { rows: [], rowCount: 1 };
    }
    throw new Error("Unexpected database query");
  });

  const baseUrl = await createTestServer(t);
  const projectResponse = await fetch(`${baseUrl}/project/42/unvolunteer`, {
    method: "POST",
    headers: { "x-test-user-id": "17" },
    redirect: "manual",
  });
  const dashboardResponse = await fetch(
    `${baseUrl}/dashboard/project/42/remove-volunteer`,
    {
      method: "POST",
      headers: { "x-test-user-id": "17" },
      redirect: "manual",
    }
  );

  assert.equal(projectResponse.headers.get("location"), "/project/42");
  assert.equal(dashboardResponse.headers.get("location"), "/dashboard");
  assert.deepEqual(deleteCalls, [[42, 17], [42, 17]]);
});

test("signup is idempotent and project lookup is scoped to the requested user", async (t) => {
  const queries = [];
  t.mock.method(db, "query", async (query, params) => {
    queries.push({ query, params });
    if (query.includes("INSERT INTO project_volunteers")) {
      return { rows: [], rowCount: 0 };
    }
    return { rows: [{ project_id: 42, p_title: "Community Garden" }], rowCount: 1 };
  });

  assert.equal(await assignVolunteerToProject(42, 17), false);
  const projects = await getprojectVolunteersByUserId(17);

  assert.equal(queries[0].query.includes("ON CONFLICT (project_id, user_id) DO NOTHING"), true);
  assert.deepEqual(queries[1].params, [17]);
  assert.deepEqual(projects, [{ project_id: 42, p_title: "Community Garden" }]);
});

test("dashboard controller loads projects for the session user", async (t) => {
  const projectRows = [{ project_id: 42, p_title: "Community Garden" }];
  let queryParams;
  let renderedView;
  let renderedLocals;
  t.mock.method(db, "query", async (query, params) => {
    queryParams = params;
    return { rows: projectRows, rowCount: projectRows.length };
  });

  await showDashboard(
    { session: { user: { user_id: 17, name: "Test User", email: "test@example.com" } } },
    {
      render(view, locals) {
        renderedView = view;
        renderedLocals = locals;
      },
    }
  );

  assert.deepEqual(queryParams, [17]);
  assert.equal(renderedView, "dashboard");
  assert.deepEqual(renderedLocals.projects, projectRows);
});

test("project volunteer controls only appear for logged-in users and reflect signup state", async () => {
  const project = {
    project_id: 42,
    title: "Community Garden",
    description: "Help plant a garden.",
    location: "Town",
    date: "2026-06-01",
    organization_id: 1,
    organization_name: "Community Org",
  };
  const commonLocals = { project, categories: [] };
  const anonymousPage = await renderView("project.ejs", commonLocals);
  const signupPage = await renderView("project.ejs", {
    ...commonLocals,
    user: { user_id: 17, role_name: "user" },
    userIsVolunteer: false,
  });
  const removalPage = await renderView("project.ejs", {
    ...commonLocals,
    user: { user_id: 17, role_name: "user" },
    userIsVolunteer: true,
  });

  assert.equal(anonymousPage.includes("/project/42/volunteer"), false);
  assert.equal(signupPage.includes('action="/project/42/volunteer"'), true);
  assert.equal(signupPage.includes('action="/project/42/unvolunteer"'), false);
  assert.equal(removalPage.includes('action="/project/42/unvolunteer"'), true);
  assert.equal(removalPage.includes('action="/project/42/volunteer"'), false);
});

test("dashboard renders each signup with its removal option and handles an empty list", async () => {
  const project = {
    project_id: 42,
    p_title: "Community Garden",
    p_location: "Town",
    p_date: "2026-06-01",
  };
  const populatedPage = await renderView("dashboard.ejs", {
    projects: [project],
    name: "Test User",
    email: "test@example.com",
  });
  const emptyPage = await renderView("dashboard.ejs", {
    projects: [],
    name: "Test User",
    email: "test@example.com",
  });

  assert.equal(populatedPage.includes("Community Garden"), true);
  assert.equal(
    populatedPage.includes('action="/dashboard/project/42/remove-volunteer"'),
    true
  );
  assert.equal(emptyPage.includes("You have not signed up for any projects yet."), true);
});
