import { db } from "@/db/client";
import { requirePageRole } from "@/lib/page-authorization";
import { AdminAccessDenied } from "@/components/admin-access-denied";

export const dynamic = "force-dynamic";

const paymentStatuses = [
  { status: "COMPLETADO" as const, label: "Pagos completados" },
  { status: "PENDIENTE" as const, label: "Pagos pendientes" },
  { status: "REEMBOLSADO" as const, label: "Pagos reembolsados" },
  { status: "FALLIDO" as const, label: "Pagos fallidos" },
];

function formatAmount(amount: number, currency: string) {
  return `${amount.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
}

function formatDate(date: Date | null) {
  return date
    ? date.toLocaleDateString("es-MX", { year: "numeric", month: "short", day: "numeric" })
    : "Sin vencimiento";
}

export default async function AdminMembershipsPage() {
  const admin = await requirePageRole("SUPER_ADMIN");
  if (!admin) return <AdminAccessDenied />;

  const now = new Date();
  const activeMembershipWhere = {
    status: "ACTIVADA" as const,
    AND: [
      { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
      { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
    ],
    user: { is: { status: "ACTIVO" as const, deletedAt: null } },
  };

  const [activeMemberships, memberships, completedByCurrency, paymentsByStatus, recentPayments] = await Promise.all([
    db.license.count({ where: activeMembershipWhere }),
    db.license.findMany({
      where: activeMembershipWhere,
      orderBy: [{ expiresAt: "asc" }, { activatedAt: "desc" }],
      take: 50,
      select: {
        id: true,
        activatedAt: true,
        startsAt: true,
        expiresAt: true,
        product: { select: { name: true } },
        user: { select: { name: true, email: true } },
      },
    }),
    db.payment.groupBy({
      by: ["currency"],
      where: { status: "COMPLETADO" },
      _count: { _all: true },
      _sum: { amount: true },
      orderBy: { currency: "asc" },
    }),
    Promise.all(
      paymentStatuses.map(async ({ status, label }) => ({
        label,
        count: await db.payment.count({ where: { status } }),
      })),
    ),
    db.payment.findMany({
      orderBy: { createdAt: "desc" },
      take: 30,
      select: {
        id: true,
        userId: true,
        licenseId: true,
        amount: true,
        currency: true,
        status: true,
        providerReference: true,
        createdAt: true,
      },
    }),
  ]);

  const paymentUsers = await db.user.findMany({
    where: { id: { in: [...new Set(recentPayments.map((payment) => payment.userId))] } },
    select: { id: true, email: true },
  });
  const emailByUserId = new Map(paymentUsers.map((user) => [user.id, user.email]));

  const summary = [
    { label: "Membresías vigentes", value: activeMemberships },
    ...paymentsByStatus.map(({ label, count }) => ({ label, value: count })),
  ];

  return (
    <div>
      <h1 className="font-display text-2xl text-pizarron">Membresías y contabilidad</h1>
      <p className="mt-2 max-w-3xl text-sm text-ink/70">
        Las membresías vigentes son licencias activadas, dentro de su periodo de validez y asociadas
        a cuentas activas. Los pagos e ingresos sólo consideran transacciones registradas en esta
        plataforma; los cobros externos que no se hayan registrado no aparecerán aquí.
      </p>

      <section aria-label="Resumen de membresías y pagos" className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-5">
        {summary.map((metric) => (
          <div key={metric.label} className="rounded-md border border-ink/10 bg-white p-4">
            <p className="text-2xl font-semibold text-pizarron">{metric.value}</p>
            <p className="text-sm text-ink/60">{metric.label}</p>
          </div>
        ))}
      </section>

      <section className="mt-8">
        <h2 className="font-display text-xl text-pizarron">Ingresos registrados</h2>
        {completedByCurrency.length ? (
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {completedByCurrency.map((group) => (
              <div key={group.currency} className="rounded-md border border-ink/10 bg-white p-4">
                <p className="text-lg font-semibold text-pizarron">
                  {formatAmount(group._sum.amount ?? 0, group.currency)}
                </p>
                <p className="text-sm text-ink/60">
                  {group._count._all} pagos completados · {group.currency}
                </p>
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-3 rounded-md border border-ink/10 bg-white p-4 text-sm text-ink/60">
            Aún no hay pagos completados registrados.
          </p>
        )}
        <p className="mt-2 text-xs text-ink/50">
          Importes brutos registrados; no descuentan comisiones del proveedor, impuestos ni reembolsos parciales.
        </p>
      </section>

      <section className="mt-8">
        <h2 className="font-display text-xl text-pizarron">Membresías vigentes</h2>
        <div className="mt-3 overflow-x-auto rounded-md border border-ink/10 bg-white">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead>
              <tr className="border-b border-ink/10 text-ink/60">
                <th className="px-4 py-3">Alumno</th>
                <th className="px-4 py-3">Producto</th>
                <th className="px-4 py-3">Inicio</th>
                <th className="px-4 py-3">Vencimiento</th>
              </tr>
            </thead>
            <tbody>
              {memberships.map((membership) => (
                <tr key={membership.id} className="border-b border-ink/5 last:border-0">
                  <td className="px-4 py-3">
                    <span className="block">{membership.user?.name ?? "Cuenta no disponible"}</span>
                    <span className="text-xs text-ink/60">{membership.user?.email ?? "—"}</span>
                  </td>
                  <td className="px-4 py-3">{membership.product.name}</td>
                  <td className="px-4 py-3">{formatDate(membership.startsAt ?? membership.activatedAt)}</td>
                  <td className="px-4 py-3">{formatDate(membership.expiresAt)}</td>
                </tr>
              ))}
              {memberships.length === 0 && (
                <tr>
                  <td className="px-4 py-5 text-ink/60" colSpan={4}>No hay membresías vigentes.</td>
                </tr>
              )}
            </tbody>
          </table>
          {activeMemberships > memberships.length && (
            <p className="border-t border-ink/10 px-4 py-3 text-xs text-ink/60">
              Se muestran las primeras 50 de {activeMemberships} membresías vigentes.
            </p>
          )}
        </div>
      </section>

      <section className="mt-8">
        <h2 className="font-display text-xl text-pizarron">Movimientos de pago recientes</h2>
        <div className="mt-3 overflow-x-auto rounded-md border border-ink/10 bg-white">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead>
              <tr className="border-b border-ink/10 text-ink/60">
                <th className="px-4 py-3">Fecha</th>
                <th className="px-4 py-3">Cuenta</th>
                <th className="px-4 py-3">Membresía</th>
                <th className="px-4 py-3">Importe</th>
                <th className="px-4 py-3">Estado</th>
                <th className="px-4 py-3">Referencia</th>
              </tr>
            </thead>
            <tbody>
              {recentPayments.map((payment) => (
                <tr key={payment.id} className="border-b border-ink/5 last:border-0">
                  <td className="px-4 py-3">{formatDate(payment.createdAt)}</td>
                  <td className="px-4 py-3">{emailByUserId.get(payment.userId) ?? "Cuenta no disponible"}</td>
                  <td className="px-4 py-3">{payment.licenseId ? payment.licenseId.slice(0, 8) : "—"}</td>
                  <td className="px-4 py-3">{formatAmount(payment.amount, payment.currency)}</td>
                  <td className="px-4 py-3">{payment.status}</td>
                  <td className="px-4 py-3">{payment.providerReference ?? "—"}</td>
                </tr>
              ))}
              {recentPayments.length === 0 && (
                <tr>
                  <td className="px-4 py-5 text-ink/60" colSpan={6}>No hay movimientos registrados.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
