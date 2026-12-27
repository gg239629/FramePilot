import { motion } from "motion/react";

import {
  TVC_FLOW_VIEWS,
  TVC_VIEW_META,
  VIEW_META,
  VIEWS,
  type TvcWorkbenchView,
  type WorkbenchView,
} from "../lib/stages";
import styles from "./StageBar.module.css";

interface KvProps {
  mode?: "kv";
  current: WorkbenchView;
  completed: ReadonlySet<WorkbenchView>;
  onChange: (view: WorkbenchView) => void;
}

interface TvcProps {
  mode: "tvc";
  current: TvcWorkbenchView;
  completed: ReadonlySet<TvcWorkbenchView>;
  onChange: (view: TvcWorkbenchView) => void;
}

type Props = KvProps | TvcProps;

export function StageBar(props: Props) {
  const steps =
    props.mode === "tvc"
      ? TVC_FLOW_VIEWS.map((view) => ({
          key: view,
          index: TVC_VIEW_META[view].index,
          label: TVC_VIEW_META[view].label,
          active: view === props.current,
          done: props.completed.has(view),
          onSelect: () => props.onChange(view),
        }))
      : VIEWS.map((view) => ({
          key: view,
          index: VIEW_META[view].index,
          label: VIEW_META[view].label,
          active: view === props.current,
          done: props.completed.has(view),
          onSelect: () => props.onChange(view),
        }));

  return (
    <nav className={styles.bar} aria-label="工作阶段">
      {steps.map((step) => (
        <button
          key={step.key}
          type="button"
          className={styles.item}
          data-active={step.active}
          data-done={step.done}
          aria-current={step.active ? "step" : undefined}
          onClick={step.onSelect}
        >
          {step.active ? <motion.span layoutId="stage-indicator" className={styles.indicator} /> : null}
          <span className={styles.index}>{step.index + 1}</span>
          <span className={styles.label}>{step.label}</span>
        </button>
      ))}
    </nav>
  );
}
