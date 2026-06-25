import { Hono } from "hono";
import { Layout } from "../../views/layout";
import { requireAdmin } from "../../middleware/require-admin";
import { listAdminUsers, addAdminUser, removeAdminUser } from "../../db/admin-users";
import { logEvent } from "../../services/events";

const admins = new Hono<{ Bindings: Env; Variables: { adminEmail: string } }>();

admins.use("*", requireAdmin);

admins.get("/", async (c) => {
  const all = await listAdminUsers(c.env);
  return c.html(
    <Layout title="Admins">
      <h1>Admins</h1>
      <div class="panel">
        <table>
          <thead><tr><th>Email</th><th>Added by</th><th>Added</th><th></th></tr></thead>
          <tbody>
            {all.map((a) => (
              <tr>
                <td>{a.email}</td>
                <td>{a.added_by}</td>
                <td>{a.created_at}</td>
                <td>
                  <form method="post" action={`/admin/admins/${a.id}/remove`}>
                    <button type="submit" disabled={all.length <= 1}>Remove</button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <h3 style="margin-top:24px;">Add admin</h3>
        <form method="post" action="/admin/admins">
          <input type="email" name="email" placeholder="newadmin@company.com" required />
          <button type="submit">Add</button>
        </form>
      </div>
    </Layout>
  );
});

admins.post("/", async (c) => {
  const body = await c.req.formData();
  const email = String(body.get("email") ?? "").trim();
  if (!email) return c.text("Email is required", 400);

  try {
    await addAdminUser(c.env, email, c.get("adminEmail"));
  } catch (err) {
    if ((err as Error).message.includes("UNIQUE")) {
      return c.text(`${email} is already an admin`, 409);
    }
    throw err;
  }
  await logEvent(c.env, { source: "admin", level: "success", message: `Admin ${email} added by ${c.get("adminEmail")}` });
  return c.redirect("/admin/admins");
});

admins.post("/:id/remove", async (c) => {
  const id = Number(c.req.param("id"));
  const result = await removeAdminUser(c.env, id);
  if (!result.ok) {
    return c.text(result.reason ?? "Could not remove admin", 409);
  }
  await logEvent(c.env, { source: "admin", level: "warning", message: `Admin id ${id} removed by ${c.get("adminEmail")}` });
  return c.redirect("/admin/admins");
});

export default admins;
