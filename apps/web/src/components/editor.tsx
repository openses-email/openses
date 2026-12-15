// Rich text editor for emails and templates. Gmail-style toolbar, HTML source toggle, variable insert.
import { useEffect, useState } from "react";
import { useEditor, EditorContent, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import TextAlign from "@tiptap/extension-text-align";
import { Bold, Italic, Underline as UnderlineIcon, Strikethrough, Link2, List, ListOrdered, Quote, Code2, AlignLeft, AlignCenter, AlignRight, Undo2, Redo2, RemoveFormatting, Braces, Heading2, Minus } from "lucide-react";
import { cn } from "@/lib/utils";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export function RichTextEditor({ value, onChange, placeholder = "Write your email…", variables = [], minHeight = 220, maxHeight, className, compact, onEditor }: {
  value: string; onChange: (html: string) => void; placeholder?: string; variables?: string[]; minHeight?: number; /** Past this the text scrolls inside the box instead of growing it, e.g. "40vh". */ maxHeight?: string; className?: string; compact?: boolean;
  /** Hands the live editor to a neighbour that needs the selection, such as the AI button. */
  onEditor?: (editor: Editor | null) => void;
}) {
  const [html, setHtml] = useState(false);
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] }, link: { openOnClick: false, autolink: true, defaultProtocol: "https" } }),
      Placeholder.configure({ placeholder }),
      TextAlign.configure({ types: ["heading", "paragraph"] }),
    ],
    content: value,
    editorProps: { attributes: { class: "prose-email focus:outline-none", style: `min-height:${minHeight}px` } },
    onUpdate: ({ editor }) => onChange(editor.getHTML()),
  });

  useEffect(() => { onEditor?.(editor); return () => onEditor?.(null); }, [editor]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the editor in sync when the value changes from outside (template pick, reset).
  useEffect(() => {
    if (!editor || html) return;
    if (editor.getHTML() !== value && !(value === "" && editor.getHTML() === "<p></p>")) editor.commands.setContent(value || "", { emitUpdate: false });
  }, [value, editor, html]);

  if (!editor) return null;

  const btn = (label: string, icon: React.ReactNode, onClick: () => void, active = false, disabled = false) => (
    <Tooltip key={label}>
      <TooltipTrigger asChild>
        <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={onClick} disabled={disabled || html} className={cn("inline-flex h-7 w-7 items-center justify-center rounded-md text-foreground/70 transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40", active && "bg-muted text-foreground")}>{icon}</button>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="text-[11px]">{label}</TooltipContent>
    </Tooltip>
  );
  const sep = <span className="mx-1 h-4 w-px bg-border" />;
  const setLink = () => {
    const prev = editor.getAttributes("link").href as string | undefined;
    const url = window.prompt("Link URL", prev ?? "https://");
    if (url === null) return;
    if (!url) editor.chain().focus().unsetLink().run();
    else editor.chain().focus().extendMarkRange("link").setLink({ href: url }).run();
  };

  return (
    <div className={cn("overflow-hidden rounded-lg border border-input bg-white focus-within:ring-2 focus-within:ring-ring/40", className)}>
      <div className="flex flex-wrap items-center gap-px border-b border-border bg-canvas/70 px-1.5 py-1">
        {btn("Undo", <Undo2 size={14} />, () => editor.chain().focus().undo().run(), false, !editor.can().undo())}
        {btn("Redo", <Redo2 size={14} />, () => editor.chain().focus().redo().run(), false, !editor.can().redo())}
        {sep}
        {btn("Bold", <Bold size={14} />, () => editor.chain().focus().toggleBold().run(), editor.isActive("bold"))}
        {btn("Italic", <Italic size={14} />, () => editor.chain().focus().toggleItalic().run(), editor.isActive("italic"))}
        {btn("Underline", <UnderlineIcon size={14} />, () => editor.chain().focus().toggleUnderline().run(), editor.isActive("underline"))}
        {btn("Strikethrough", <Strikethrough size={14} />, () => editor.chain().focus().toggleStrike().run(), editor.isActive("strike"))}
        {btn("Link", <Link2 size={14} />, setLink, editor.isActive("link"))}
        {sep}
        {!compact && btn("Heading", <Heading2 size={14} />, () => editor.chain().focus().toggleHeading({ level: 2 }).run(), editor.isActive("heading", { level: 2 }))}
        {btn("Bulleted list", <List size={14} />, () => editor.chain().focus().toggleBulletList().run(), editor.isActive("bulletList"))}
        {btn("Numbered list", <ListOrdered size={14} />, () => editor.chain().focus().toggleOrderedList().run(), editor.isActive("orderedList"))}
        {btn("Quote", <Quote size={14} />, () => editor.chain().focus().toggleBlockquote().run(), editor.isActive("blockquote"))}
        {!compact && btn("Code", <Code2 size={14} />, () => editor.chain().focus().toggleCode().run(), editor.isActive("code"))}
        {!compact && btn("Divider", <Minus size={14} />, () => editor.chain().focus().setHorizontalRule().run())}
        {!compact && sep}
        {!compact && btn("Align left", <AlignLeft size={14} />, () => editor.chain().focus().setTextAlign("left").run(), editor.isActive({ textAlign: "left" }))}
        {!compact && btn("Align center", <AlignCenter size={14} />, () => editor.chain().focus().setTextAlign("center").run(), editor.isActive({ textAlign: "center" }))}
        {!compact && btn("Align right", <AlignRight size={14} />, () => editor.chain().focus().setTextAlign("right").run(), editor.isActive({ textAlign: "right" }))}
        {sep}
        {btn("Clear formatting", <RemoveFormatting size={14} />, () => editor.chain().focus().unsetAllMarks().clearNodes().run())}
        {variables.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger onMouseDown={(e) => e.preventDefault()} disabled={html} className="ml-0.5 inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12px] text-foreground/70 hover:bg-muted hover:text-foreground disabled:opacity-40"><Braces size={13} /> Variable</DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {variables.map((v) => <DropdownMenuItem key={v} className="mono text-[12px]" onClick={() => editor.chain().focus().insertContent(`{{${v}}}`).run()}>{`{{${v}}}`}</DropdownMenuItem>)}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <button type="button" onClick={() => setHtml((h) => !h)} className={cn("ml-auto inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] text-foreground/70 hover:bg-muted hover:text-foreground", html && "bg-muted text-foreground")}><Code2 size={12} /> HTML</button>
      </div>
      {html ? (
        <textarea value={value} onChange={(e) => { onChange(e.target.value); }} onBlur={() => editor.commands.setContent(value || "", { emitUpdate: false })} className="font-code w-full resize-y bg-white px-3 py-2.5 text-[12.5px] leading-relaxed outline-none" style={{ minHeight }} spellCheck={false} />
      ) : (
        <EditorContent editor={editor} className={cn("px-3.5 py-2.5 text-[13.5px] leading-relaxed", maxHeight && "overflow-y-auto")} style={maxHeight ? { maxHeight } : undefined} />
      )}
    </div>
  );
}
