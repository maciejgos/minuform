"use client";

import { Children, isValidElement, useState, useCallback, type AriaAttributes, type ReactNode, type Ref } from "react";
import { Button, FieldError, ListBox, ListBoxItem, Popover, Select as AriaSelect, SelectValue } from "react-aria-components";
import "./select.css";

type Option = { value: string; label: string; disabled: boolean };
type OptionProps = { value?: string | number; children?: ReactNode; disabled?: boolean };

function text(children: ReactNode): string {
  return Children.toArray(children).map(child => isValidElement<OptionProps>(child)
    ? text(child.props.children) : String(child)).join("");
}

// Existing option declarations describe the collection; React Aria owns all interaction.
function options(children: ReactNode): Option[] {
  return Children.toArray(children).flatMap(child => {
    if (!isValidElement<OptionProps>(child)) return [];
    if (child.type !== "option") return options(child.props.children);
    return [{ value: String(child.props.value ?? text(child.props.children)),
      label: text(child.props.children), disabled: !!child.props.disabled }];
  });
}

interface SelectProps extends AriaAttributes {
  children: ReactNode;
  value?: string | number;
  defaultValue?: string | number;
  onValueChange?: (value: string) => void;
  name?: string;
  required?: boolean;
  disabled?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

/** Shared Quiet Editorial single-select. Supports FormData, reset and native validation. */
export function Select({ children, value, defaultValue, onValueChange, name, required, disabled, ref, ...aria }: SelectProps) {
  const items = options(children);
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const attachTrigger = useCallback((node: HTMLButtonElement | null) => {
    // Escape wrapping labels so choosing an option cannot reactivate the trigger.
    // Stay inside native dialogs and the shell to retain top-layer access and tokens.
    setContainer(node?.closest<HTMLElement>("dialog, [data-destination]") ?? null);
    if (typeof ref === "function") ref(node);
    else if (ref) ref.current = node;
  }, [ref]);
  return <AriaSelect {...aria} className="mf-select" name={name}
    selectedKey={value === undefined ? undefined : String(value)}
    defaultSelectedKey={defaultValue === undefined ? items[0]?.value : String(defaultValue)}
    onSelectionChange={key => onValueChange?.(String(key ?? ""))}
    isRequired={required} isDisabled={disabled} validationBehavior="native"
    isInvalid={aria["aria-invalid"] === true || aria["aria-invalid"] === "true" || undefined}>
    <Button className="mf-select-trigger" ref={attachTrigger}>
      <SelectValue className="mf-select-value" />
      <svg className="mf-select-chevron" aria-hidden="true" viewBox="0 0 16 16" width="16" height="16">
        <path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </Button>
    <Popover className="mf-select-popover" UNSTABLE_portalContainer={container ?? undefined} placement="bottom start" offset={6}>
      <ListBox className="mf-select-list" items={items}>
        {item => <ListBoxItem className="mf-select-option" id={item.value} textValue={item.label} isDisabled={item.disabled}>
          {({ isSelected }) => <><span>{item.label}</span><span aria-hidden="true">{isSelected ? "✓" : ""}</span></>}
        </ListBoxItem>}
      </ListBox>
    </Popover>
    <FieldError className="mf-select-error" />
  </AriaSelect>;
}
