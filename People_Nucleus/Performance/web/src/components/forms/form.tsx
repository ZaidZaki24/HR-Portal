"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { CircleAlert } from "lucide-react";
import {
  createContext,
  startTransition,
  use,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type FormEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import {
  FormProvider,
  get,
  useForm,
  useFormContext as useHookFormContext,
  useFormState,
  type FieldErrors as HookFieldErrors,
} from "react-hook-form";
import type { z } from "zod";

import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { CLIENT_CHECK_MESSAGE } from "@/lib/form-rules";
import {
  fieldId,
  summaryItems,
  type FieldErrors,
  type FormState,
  type FormValues,
} from "@/lib/forms";
import { SHOW_HELP_TEXT } from "@/lib/copy";
import { cn } from "@/lib/utils";

/**
 * The one form pattern for the app (CONTRIBUTING.md, "Forms").
 *
 * - React Hook Form checks the form's Zod schema on submit: the fixed rules
 *   only (required, format, length, choices; src/lib/form-rules.ts). If one
 *   fails, nothing is sent.
 * - Otherwise the answers, as typed, go to a Server Action through
 *   useActionState, and the backend checks every answer again. Its answer is
 *   the one that counts; rules whose limits are run-time settings are only
 *   checked there.
 * - Either way an error looks and reads the same: a summary at the top takes
 *   focus and links to each field; each field shows its own message and is
 *   marked invalid. The browser's own checks are off (noValidate).
 * - Answers stay in the fields after an error, so nothing typed is lost.
 * - Name each field by its path in the request body ("content.target"), so
 *   the backend's error for it lands beside it.
 * - `labels` lists the form's fields once, in order: it names them in the
 *   summary and labels each field.
 */

type FormContextValue = {
  fieldErrors: FieldErrors;
  labels: Readonly<Record<string, string>>;
  idScope?: string;
};

const FormContext = createContext<FormContextValue | null>(null);

/** Who answered last: the browser's check, or the backend. */
type Outcome = "none" | "browser" | "backend";

type ActionFormProps<V extends FormValues> = {
  action: (formData: FormData) => void;
  state: FormState<V>;
  pending: boolean;
  /** The fixed rules, checked before sending. Build it with `apiSchema`. */
  schema: z.ZodType;
  /**
   * The fields' starting values, shaped as the schema reads them (nested for
   * "value.opens", a list for checkboxes). Defaults to `state.values`.
   */
  defaultValues?: Record<string, unknown>;
  /** Field name -> label, in the order the fields appear. */
  labels: Readonly<Record<keyof V & string, string>>;
  /**
   * Prefixes the fields' ids, for a screen with more than one form holding a
   * field of the same name (two "reason" boxes); ids must be unique.
   */
  idScope?: string;
  submitLabel: string;
  /** Shown on the button while the backend checks the answers. */
  pendingLabel?: string;
  /**
   * A second way to send the same answers, such as "Save as draft". Both
   * buttons then send `intent`: "submit" for the main one, this value for
   * the second.
   */
  secondary?: { label: string; value: string };
  children: ReactNode;
  className?: string;
} & Pick<ComponentProps<"form">, "aria-label" | "aria-labelledby">;

/** The browser check's errors, by field path, for the fields on the form. */
function browserErrors(
  errors: HookFieldErrors,
  fields: readonly string[],
): FieldErrors {
  const found: FieldErrors = {};
  for (const field of fields) {
    // react-hook-form 7.92 types `get` as `unknown` unless told the result.
    const message: unknown = get<
      HookFieldErrors,
      { message?: unknown } | undefined
    >(errors, field)?.message;
    if (typeof message === "string" && message) found[field] = [message];
  }
  return found;
}

export function ActionForm<V extends FormValues>({
  action,
  state,
  pending,
  schema,
  defaultValues,
  labels,
  idScope,
  submitLabel,
  pendingLabel = "Checking…",
  secondary,
  children,
  className,
  ...aria
}: ActionFormProps<V>) {
  const form = useForm<V>({
    resolver: zodResolver(schema as z.ZodType<V, V>) as never,
    defaultValues: (defaultValues ?? state.values) as never,
    mode: "onSubmit",
    // Messages stay until the next submit, like the backend's.
    reValidateMode: "onSubmit",
    // The summary takes focus, not the first field.
    shouldFocusError: false,
  });
  const { errors } = useFormState({ control: form.control });
  const formRef = useRef<HTMLFormElement>(null);
  const [outcome, setOutcome] = useState<Outcome>("none");
  const [browserAttempts, setBrowserAttempts] = useState(0);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    void form.handleSubmit(
      () => {
        setOutcome("backend");
        // The fields as typed; the backend trims and converts them.
        const formData = new FormData(formRef.current!);
        // Which button sent them, when the form has two.
        if (submitter instanceof HTMLButtonElement && submitter.name) {
          formData.set(submitter.name, submitter.value);
        }
        startTransition(() => action(formData));
      },
      () => {
        setOutcome("browser");
        setBrowserAttempts((count) => count + 1);
      },
    )(event);
  }

  const fields = Object.keys(labels);
  const failed =
    outcome === "browser" ||
    (outcome === "backend" && state.status === "error");
  const fieldErrors: FieldErrors =
    outcome === "browser"
      ? browserErrors(errors, fields)
      : failed
        ? state.fieldErrors
        : {};
  const message =
    outcome === "browser" ? CLIENT_CHECK_MESSAGE : (state.message ?? "");

  return (
    <FormProvider {...form}>
      <FormContext value={{ fieldErrors, labels, idScope }}>
        <form
          ref={formRef}
          onSubmit={onSubmit}
          noValidate
          data-form
          className={cn("flex max-w-xl flex-col gap-6", className)}
          {...aria}
        >
          {failed ? (
            <ErrorSummary
              message={message}
              // Each refused attempt, by either side, moves focus to the summary.
              attempt={`${browserAttempts}-${state.attempt}`}
            />
          ) : null}
          <FieldGroup>{children}</FieldGroup>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <Button
              type="submit"
              name={secondary ? "intent" : undefined}
              value={secondary ? "submit" : undefined}
              disabled={pending}
              className="h-10 px-4 sm:self-start md:h-9"
            >
              {pending ? pendingLabel : submitLabel}
            </Button>
            {secondary ? (
              <Button
                type="submit"
                variant="outline"
                name="intent"
                value={secondary.value}
                disabled={pending}
                className="h-10 px-4 sm:self-start md:h-9"
              >
                {secondary.label}
              </Button>
            ) : null}
            {/* Always rendered, so a screen reader announces the message when it appears. */}
            <p role="status" className="text-sm" data-testid="form-status">
              {outcome === "backend" && state.status === "success"
                ? state.message
                : ""}
            </p>
          </div>
        </form>
      </FormContext>
    </FormProvider>
  );
}

function useFormContext(): FormContextValue {
  const context = use(FormContext);
  if (!context) {
    throw new Error("Form fields must be inside an ActionForm");
  }
  return context;
}

function ErrorSummary({
  message,
  attempt,
}: {
  message: string;
  attempt: string;
}) {
  const { fieldErrors, labels, idScope } = useFormContext();
  const ref = useRef<HTMLDivElement>(null);
  const headingId = useId();
  const items = summaryItems(fieldErrors, labels, idScope);

  // Each refused attempt moves focus here, so the person hears what to fix.
  useEffect(() => {
    ref.current?.focus();
  }, [attempt]);

  function focusField(event: MouseEvent<HTMLAnchorElement>, href: string) {
    const target = document.getElementById(href.slice(1));
    if (target) {
      event.preventDefault();
      target.focus();
    }
  }

  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="group"
      aria-labelledby={headingId}
      data-testid="error-summary"
      className="border-destructive focus-visible:ring-ring/50 scroll-mt-28 rounded-lg border border-l-4 px-4 py-3 outline-none focus-visible:ring-3"
    >
      <h2
        id={headingId}
        className="text-destructive flex items-center gap-2 text-sm font-medium"
      >
        <CircleAlert aria-hidden className="size-4 shrink-0" />
        {message}
      </h2>
      {items.length > 0 ? (
        <ul className="mt-2 flex flex-col gap-1 text-sm">
          {items.map((item, index) => (
            <li key={index}>
              {item.href ? (
                <a
                  href={item.href}
                  onClick={(event) => focusField(event, item.href!)}
                  className="text-destructive underline underline-offset-4"
                >
                  {item.text}
                </a>
              ) : (
                item.text
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function useField(name: string) {
  const { fieldErrors, labels, idScope } = useFormContext();
  const { register } = useHookFormContext();
  const id = fieldId(name, idScope);
  const errors = fieldErrors[name] ?? [];
  return {
    id,
    descriptionId: `${id}-description`,
    errorId: `${id}-error`,
    label: labels[name] ?? name,
    register: () => register(name),
    errors,
    invalid: errors.length > 0,
  };
}

type FieldField = ReturnType<typeof useField>;

/**
 * Whether a field's hint shows. Hints are off with the rest of the
 * explanatory text (A-101), except the ones a person needs to fill the field
 * in: the weight left to 100%, the unit of a figure (`essential`).
 */
function shown(description: ReactNode, essential: boolean | undefined) {
  return Boolean(description) && (SHOW_HELP_TEXT || Boolean(essential));
}

function describedBy(
  field: FieldField,
  description: ReactNode,
  essential?: boolean,
) {
  return (
    [
      shown(description, essential) ? field.descriptionId : null,
      field.invalid ? field.errorId : null,
    ]
      .filter(Boolean)
      .join(" ") || undefined
  );
}

function Label({ field, required }: { field: FieldField; required: boolean }) {
  return (
    <FieldLabel htmlFor={field.id}>
      {field.label}
      {required ? null : (
        <span className="text-muted-foreground font-normal">(optional)</span>
      )}
    </FieldLabel>
  );
}

function Message({ field }: { field: FieldField }) {
  if (!field.invalid) return null;
  // Not role="alert": the summary is announced; each field's message is read
  // through aria-describedby when the field gets focus.
  return (
    <FieldError id={field.errorId} role={undefined}>
      {field.errors.join(" ")}
    </FieldError>
  );
}

type CommonFieldProps = {
  name: string;
  description?: ReactNode;
  /** The hint shows even with explanatory text switched off (A-101). */
  essential?: boolean;
  /** Shown as "(optional)" when false. The backend decides what is required. */
  required?: boolean;
};

const CONTROL = "h-10 scroll-mt-28 md:h-9";

// The same gap under the label whether or not an error shows below the field
// (shadcn's description tightens only when it is second to last).
const DESCRIPTION = "-mt-1";

/** A one-line answer: text, a number (inputMode="decimal") or a date (type="date"). */
export function TextField({
  name,
  description,
  essential,
  required = false,
  className,
  ...input
}: CommonFieldProps &
  Omit<
    ComponentProps<"input">,
    "name" | "id" | "defaultValue" | "value" | "required" | "ref"
  >) {
  const field = useField(name);
  return (
    <Field data-invalid={field.invalid || undefined}>
      <Label field={field} required={required} />
      {shown(description, essential) ? (
        <FieldDescription id={field.descriptionId} className={DESCRIPTION}>
          {description}
        </FieldDescription>
      ) : null}
      <Input
        id={field.id}
        {...field.register()}
        required={required}
        aria-invalid={field.invalid || undefined}
        aria-describedby={describedBy(field, description, essential)}
        className={cn(CONTROL, className)}
        {...input}
      />
      <Message field={field} />
    </Field>
  );
}

/** A longer answer, such as the reason an action needs. */
export function TextareaField({
  name,
  description,
  essential,
  required = false,
  className,
  ...textarea
}: CommonFieldProps &
  Omit<
    ComponentProps<"textarea">,
    "name" | "id" | "defaultValue" | "value" | "required" | "ref"
  >) {
  const field = useField(name);
  return (
    <Field data-invalid={field.invalid || undefined}>
      <Label field={field} required={required} />
      {shown(description, essential) ? (
        <FieldDescription id={field.descriptionId} className={DESCRIPTION}>
          {description}
        </FieldDescription>
      ) : null}
      <Textarea
        id={field.id}
        {...field.register()}
        required={required}
        dir="auto"
        aria-invalid={field.invalid || undefined}
        aria-describedby={describedBy(field, description, essential)}
        className={cn("scroll-mt-28", className)}
        {...textarea}
      />
      <Message field={field} />
    </Field>
  );
}

export type Choice = { value: string; label: string };

/**
 * One choice from a few, as radio buttons: every option visible, no menu to
 * open (BRD section 3: dense and quiet). For long lists use a search instead.
 */
export function ChoiceField({
  name,
  description,
  essential,
  required = false,
  choices,
}: CommonFieldProps & { choices: readonly Choice[] }) {
  const field = useField(name);
  return (
    <FieldSet
      data-invalid={field.invalid || undefined}
      aria-describedby={describedBy(field, description, essential)}
      className="gap-2"
    >
      <FieldLegend
        variant="label"
        className={cn("mb-0 flex gap-2", field.invalid && "text-destructive")}
      >
        {field.label}
        {required ? null : (
          <span className="text-muted-foreground font-normal">(optional)</span>
        )}
      </FieldLegend>
      {shown(description, essential) ? (
        <FieldDescription id={field.descriptionId} className={DESCRIPTION}>
          {description}
        </FieldDescription>
      ) : null}
      <div className="grid gap-2 sm:grid-cols-2">
        {choices.map((choice, index) => (
          <label
            key={choice.value}
            className={cn(
              "border-input has-checked:border-brand has-checked:bg-brand-tint has-focus-visible:ring-ring/50 flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border px-3 text-sm transition-colors has-focus-visible:ring-3",
              field.invalid && "border-destructive",
            )}
          >
            <input
              type="radio"
              // The first option carries the field's id, so the summary's link lands on it.
              id={index === 0 ? field.id : `${field.id}-${choice.value}`}
              {...field.register()}
              value={choice.value}
              required={required}
              className="accent-brand size-4 shrink-0 scroll-mt-28 outline-none"
            />
            {choice.label}
          </label>
        ))}
      </div>
      <Message field={field} />
    </FieldSet>
  );
}

/**
 * Several choices from a few, as checkboxes (every option visible). The
 * field's value is the list of ticked values.
 */
export function ChoicesField({
  name,
  description,
  essential,
  choices,
}: Omit<CommonFieldProps, "required"> & { choices: readonly Choice[] }) {
  const field = useField(name);
  return (
    <FieldSet
      data-invalid={field.invalid || undefined}
      aria-describedby={describedBy(field, description, essential)}
      className="gap-2"
    >
      <FieldLegend
        variant="label"
        className={cn("mb-0", field.invalid && "text-destructive")}
      >
        {field.label}
      </FieldLegend>
      {shown(description, essential) ? (
        <FieldDescription id={field.descriptionId} className={DESCRIPTION}>
          {description}
        </FieldDescription>
      ) : null}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {choices.map((choice, index) => (
          <label
            key={choice.value}
            className={cn(
              "border-input has-checked:border-brand has-checked:bg-brand-tint has-focus-visible:ring-ring/50 flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border px-3 text-sm transition-colors has-focus-visible:ring-3",
              field.invalid && "border-destructive",
            )}
          >
            <input
              type="checkbox"
              // The first option carries the field's id, so the summary's link lands on it.
              id={index === 0 ? field.id : `${field.id}-${choice.value}`}
              {...field.register()}
              value={choice.value}
              className="accent-brand size-4 shrink-0 scroll-mt-28 outline-none"
            />
            {choice.label}
          </label>
        ))}
      </div>
      <Message field={field} />
    </FieldSet>
  );
}

export type ChoiceGroup = { label: string; choices: readonly Choice[] };

/**
 * One choice from a longer list, grouped (for example scorecard lines by
 * scorecard): a native select, so it works the same by keyboard, screen
 * reader and phone. For a handful of options use ChoiceField instead.
 */
export function SelectField({
  name,
  description,
  essential,
  required = false,
  groups,
  placeholder = "Choose…",
}: CommonFieldProps & {
  groups: readonly ChoiceGroup[];
  placeholder?: string;
}) {
  const field = useField(name);
  return (
    <Field data-invalid={field.invalid || undefined}>
      <Label field={field} required={required} />
      {shown(description, essential) ? (
        <FieldDescription id={field.descriptionId} className={DESCRIPTION}>
          {description}
        </FieldDescription>
      ) : null}
      <select
        id={field.id}
        {...field.register()}
        required={required}
        aria-invalid={field.invalid || undefined}
        aria-describedby={describedBy(field, description, essential)}
        className={cn(
          "border-input focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 w-full min-w-0 rounded-lg border bg-transparent px-2.5 text-base outline-none focus-visible:ring-3 aria-invalid:ring-3 md:text-sm",
          CONTROL,
        )}
      >
        <option value="">{placeholder}</option>
        {groups.map((group) => (
          <optgroup key={group.label} label={group.label}>
            {group.choices.map((choice) => (
              <option key={choice.value} value={choice.value}>
                {choice.label}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <Message field={field} />
    </Field>
  );
}

/**
 * One file, such as the filled-in results template (plan R2-3A). The form
 * sends the file itself with the other answers; the Server Action reads it
 * from the FormData. Check it with `chosenFile` in the schema.
 */
export function FileField({
  name,
  description,
  essential,
  required = false,
  accept,
}: CommonFieldProps & { accept?: string }) {
  const field = useField(name);
  return (
    <Field data-invalid={field.invalid || undefined}>
      <Label field={field} required={required} />
      {shown(description, essential) ? (
        <FieldDescription id={field.descriptionId} className={DESCRIPTION}>
          {description}
        </FieldDescription>
      ) : null}
      <Input
        id={field.id}
        type="file"
        accept={accept}
        {...field.register()}
        required={required}
        aria-invalid={field.invalid || undefined}
        aria-describedby={describedBy(field, description, essential)}
        className={cn(
          CONTROL,
          "file:text-foreground cursor-pointer py-1.5 md:py-1",
        )}
      />
      <Message field={field} />
    </Field>
  );
}

/** A value the form sends without asking for it, such as which entity a change is for. */
export function HiddenField({ name }: { name: string }) {
  const { register } = useHookFormContext();
  return <input type="hidden" {...register(name)} />;
}
