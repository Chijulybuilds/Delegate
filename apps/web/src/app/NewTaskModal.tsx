import { estimateSize, isManagerRole, SIZE_META, type TaskPlan, type TaskPriority, type TaskSize } from '@delegate/shared';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useToast } from '../components/Toast';
import { Button, DateTimePicker, Field, Input, Modal, Select, Textarea } from '../components/ui';
import { api } from '../lib/api';
import { toLocalInput } from '../lib/format';
import { useCreateTask, type WorkspaceData } from './data';
import { departmentOptions, memberOptions, priorityOptions, sizeOptions, suggestDue } from './options';

const defaultDue = (size: TaskSize = 'm') => toLocalInput(suggestDue(size));

export function NewTaskModal({ open, onClose, ws }: { open: boolean; onClose: () => void; ws: WorkspaceData }) {
  const create = useCreateTask();
  const toast = useToast();
  const isManager = isManagerRole(ws.me.role);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [assigneeId, setAssigneeId] = useState(ws.me.userId);
  const [departmentId, setDepartmentId] = useState<string>('');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  // Size sets a fair deadline (until the deadline is picked by hand) and keeps Insights fair.
  const [size, setSize] = useState<TaskSize>('m');
  const [due, setDue] = useState(() => defaultDue());
  const [dueTouched, setDueTouched] = useState(false);
  const [sizeTouched, setSizeTouched] = useState(false);
  const sized = ws.features?.taskSize !== false;
  // Weighted scheduling: the server weighs the task (AI when it's set up) and suggests a deadline
  // that allows for the work already waiting on the person it's for.
  const [plan, setPlan] = useState<TaskPlan | null>(null);
  const [planning, setPlanning] = useState(false);
  const asked = useRef(0);

  useEffect(() => {
    if (open) {
      setTitle('');
      setDescription('');
      setAssigneeId(isManager ? (ws.members.find((m) => m.userId !== ws.me.userId)?.userId ?? ws.me.userId) : ws.me.userId);
      setDepartmentId('');
      setPriority('medium');
      setSize('m');
      setDue(defaultDue());
      setDueTouched(false);
      setSizeTouched(false);
      setPlan(null);
    }
  }, [open, isManager, ws.members, ws.me.userId]);

  // Until a size is picked by hand, it follows the words ("Call…" is Quick, "Edit the video…" Large),
  // and the suggested deadline follows the size.
  useEffect(() => {
    if (!open || sizeTouched || !title.trim()) return;
    const guess = estimateSize(title, description);
    setSize(guess);
    if (!dueTouched) setDue(defaultDue(guess));
  }, [open, title, description, sizeTouched, dueTouched]);

  // A moment after typing stops, the weighted plan replaces that first guess.
  const sizeKey = sizeTouched ? size : null; // a size picked by hand is planned around; a guessed one isn't re-asked
  useEffect(() => {
    if (!open || title.trim().length < 4 || (sizeTouched && dueTouched)) return;
    const id = ++asked.current;
    const timer = window.setTimeout(async () => {
      setPlanning(true);
      try {
        const r = await api.post<{ plan: TaskPlan }>('/tasks/plan', { title, description, assigneeId, priority, size: sizeTouched ? size : null });
        if (id !== asked.current) return;
        setPlan(r.plan);
        if (!sizeTouched) setSize(r.plan.size);
        if (!dueTouched) setDue(toLocalInput(new Date(r.plan.dueAt)));
      } catch {
        // The quick guess above stays.
      } finally {
        if (id === asked.current) setPlanning(false);
      }
    }, 700);
    return () => window.clearTimeout(timer);
  }, [open, title, description, assigneeId, priority, sizeTouched, dueTouched, sizeKey]);
  const sizeHint = sizeTouched || !title.trim() ? undefined : planning && !plan ? 'Weighing it…' : plan ? `${plan.method === 'ai' ? 'AI · ' : ''}${plan.sizeReason}` : 'Guessed from the title. Change it if it’s bigger or smaller.';
  const dueHint = dueTouched ? undefined : plan ? plan.dueReason : sized ? `A fair deadline for a ${SIZE_META[size].label.toLowerCase()} task. Change it if you need to.` : undefined;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await create.mutateAsync({
        title,
        description,
        assigneeId,
        priority,
        ...(sized ? { size } : {}),
        dueAt: due ? new Date(due).toISOString() : null,
        ...(departmentId ? { departmentId } : {}),
      });
      const name = ws.members.find((m) => m.userId === assigneeId)?.fullName.split(' ')[0];
      toast.success(assigneeId === ws.me.userId ? 'Task added to your board' : `Assigned to ${name} — it’s on their board`);
      onClose();
    } catch (err) {
      toast.error(err);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={isManager ? 'Assign a task' : 'Add a task for yourself'} description="It lands red on the board and on everyone’s heartbeat.">
      <form onSubmit={submit} className="space-y-4" data-testid="new-task-form">
        <Field label="Title">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Finalize Q4 board deck" required minLength={3} maxLength={160} autoFocus data-testid="task-title" />
        </Field>
        <Field label="Brief" hint="What does done look like? AI uses this to check the proof.">
          <Textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="12 slides, final numbers from finance, sent to the board by 5 PM." maxLength={4000} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Assignee">
            <Select value={assigneeId} onChange={setAssigneeId} disabled={!isManager} options={memberOptions(ws.members, { meId: ws.me.userId, departments: ws.departments })} aria-label="Assignee" data-testid="task-assignee" />
          </Field>
          <Field label="Department">
            <Select value={departmentId} onChange={setDepartmentId} options={departmentOptions(ws.departments, { value: '', label: 'Assignee’s department' })} aria-label="Department" />
          </Field>
          <Field label="Priority">
            <Select value={priority} onChange={setPriority} options={priorityOptions} aria-label="Priority" />
          </Field>
          {sized && (
            <Field label="Size" hint={sizeHint}>
              <Select
                value={size}
                onChange={(v) => {
                  setSize(v);
                  setSizeTouched(true);
                  if (!dueTouched) setDue(defaultDue(v));
                }}
                options={sizeOptions}
                aria-label="Size"
                data-testid="task-size"
              />
            </Field>
          )}
          <div className={sized ? 'sm:col-span-2' : undefined}>
            <Field label="Due" hint={dueHint}>
              <DateTimePicker
                value={due}
                onChange={(v) => {
                  setDue(v);
                  setDueTouched(true);
                }}
                aria-label="Due"
                data-testid="task-due"
              />
            </Field>
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={create.isPending} data-testid="task-submit">
            {isManager ? 'Assign task' : 'Add task'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
