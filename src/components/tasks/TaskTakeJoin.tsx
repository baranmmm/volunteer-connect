import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useTranslation } from "react-i18next";
import { HandHelping, LogOut, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { translateError } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import type { Task } from "@/lib/tasks";
import { leaveTask, takeTask } from "@/lib/tasks.functions";

/**
 * Take this task (nobody assigned) / Join (others assigned) / Leave (a task you took or joined yourself), in the task
 * panel (20261224090000). The database decides who may (task self_assign, can_leave): volunteers, trustees and
 * managers who can see the task; never followers, never on "@all" group tasks.
 */
export function TaskTakeJoin({ task }: { task: Pick<Task, "id" | "self_assign" | "can_leave"> }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const take = useServerFn(takeTask),
    leave = useServerFn(leaveTask);
  const [busy, setBusy] = useState(false);
  if (!task.self_assign && !task.can_leave) return null;

  async function run(action: () => Promise<string>) {
    setBusy(true);
    try {
      toast.success(t(await action()));
    } catch (e) {
      toast.error(translateError(e));
    } finally {
      // The panel's detail (["tasks", "detail", id]) and the lists.
      await qc.invalidateQueries({ queryKey: ["tasks"] });
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="task-panel-self-assign">
      {task.self_assign && (
        <>
          <Button
            type="button"
            className="h-10"
            data-testid={task.self_assign === "take" ? "task-panel-take" : "task-panel-join"}
            disabled={busy}
            onClick={() =>
              void run(async () =>
                (await take({ data: { id: task.id } })) === "take"
                  ? "tasks.take.taken"
                  : "tasks.take.joined",
              )
            }
          >
            {task.self_assign === "take" ? <HandHelping /> : <UserPlus />}
            {t(task.self_assign === "take" ? "tasks.take.take" : "tasks.take.join")}
          </Button>
          <span className="text-xs text-muted-foreground">
            {t(task.self_assign === "take" ? "tasks.take.takeHint" : "tasks.take.joinHint")}
          </span>
        </>
      )}
      {task.can_leave && (
        <Button
          type="button"
          variant="outline"
          className="h-10"
          data-testid="task-panel-leave"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await leave({ data: { id: task.id } });
              return "tasks.take.left";
            })
          }
        >
          <LogOut />
          {t("tasks.take.leave")}
        </Button>
      )}
    </div>
  );
}
