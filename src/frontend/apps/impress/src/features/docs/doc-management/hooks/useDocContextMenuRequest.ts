import {
  MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useState,
} from 'react';

export type DocContextMenuRequest = {
  docId: string;
  position: { x: number; y: number };
  focusTarget: HTMLElement;
};

export type DocContextMenuProps = {
  contextMenuRequest?: DocContextMenuRequest;
  onContextMenuClose?: (request: DocContextMenuRequest) => void;
};

export const useDocContextMenuRequest = (docId?: string, disabled = false) => {
  const [request, setRequest] = useState<DocContextMenuRequest>();

  useEffect(() => {
    setRequest((current) =>
      !disabled && current?.docId === docId ? current : undefined,
    );
  }, [disabled, docId]);

  const onContextMenu = useCallback(
    (event: ReactMouseEvent<HTMLElement> | MouseEvent) => {
      const row = event.currentTarget;
      if (
        !docId ||
        disabled ||
        !(row instanceof HTMLElement) ||
        !(event.target instanceof Node) ||
        !row.contains(event.target)
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      setRequest({
        docId,
        position: { x: event.clientX, y: event.clientY },
        focusTarget: row.closest<HTMLElement>('.c__tree-view--row') ?? row,
      });
    },
    [disabled, docId],
  );

  const onContextMenuClose = useCallback((closed: DocContextMenuRequest) => {
    setRequest((current) => (current === closed ? undefined : current));
  }, []);

  return {
    onContextMenu,
    contextMenuRequest:
      !disabled && request?.docId === docId ? request : undefined,
    onContextMenuClose,
  };
};
