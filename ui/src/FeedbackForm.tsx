import { ChangeEvent, ClipboardEvent, DragEvent, ReactNode, useEffect, useRef, useState } from 'react';
import useThemeStore, { getContrastColor } from './ThemeStore';
import { PANEL_BG, BORDER, DIM, TEXT, UI_FONT } from './uiConstants';

// TODO: swap for the real alias once you have one set up - deliberately not your real address,
// since anything baked into a published extension's bundled JS is effectively public and
// harvestable by anyone who installs it.
const FEEDBACK_EMAIL = 'richard.consiglio@21cs.com';

type FeedbackType = 'bug' | 'feature';

interface AttachedImage {
    filename: string;
    dataUrl: string;
}

// Entirely self-contained - no extension-host involvement at all. Opening a mailto: link and
// copying an image to the system clipboard are both plain browser APIs VS Code's webview already
// allows (an external-link navigation like mailto: gets handed off to the OS's default handler);
// nothing here has anything to do with the assembly interpreter itself.
export default function FeedbackButton() {
    const [open, setOpen] = useState(false);
    return (
        <>
            <FeedbackTriggerButton onClick={() => setOpen(true)}/>
            {open && <FeedbackModal onClose={() => setOpen(false)}/>}
        </>
    );
}

// Matches RunScreen's own ToolbarButton styling (not imported directly - that would create a
// circular import, since RunScreen renders FeedbackButton itself) so it sits alongside
// Run/Step/Clear/etc. in the toolbar - deliberately a bit grayer than those (a dimmer icon color,
// same background/border) so it reads as secondary/utility rather than a core run control.
function FeedbackTriggerButton(props: { onClick: () => void }) {
    return (
        <button
            onClick={props.onClick}
            title="Report a bug or request a feature"
            style={{
                display: 'flex',
                alignItems: 'center',
                background: PANEL_BG,
                color: '#999999',
                border: BORDER,
                borderRadius: 4,
                padding: '4px 10px',
                fontSize: 12,
                fontFamily: UI_FONT,
                cursor: 'pointer',
            }}
        >
            <FeedbackIcon/>
        </button>
    );
}

function FeedbackIcon() {
    return (
        // Matching TrashIcon/QuestionMarkIcon's own width/height attribute (11) isn't actually
        // enough - this icon's drawn shape (antennae to leg-tips) only spans about 10.5 of its
        // 16-unit viewBox, versus TrashIcon's ~12 and StepIcon's ~14, so at the same declared size
        // it visually reads shorter. Sized up to 13 so its RENDERED ink height (~8.5px) actually
        // matches theirs (~8.25-8.75px), not just the raw attribute number.
        <svg width="13" height="16" viewBox="0 0 16 16" fill="none">
            <path d="M6 2.5 L8 5 L10 2.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/>
            <rect x="5" y="5" width="6" height="8" rx="3" stroke="currentColor" strokeWidth="1.3"/>
            <line x1="5" y1="7" x2="2.5" y2="6" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round"/>
            <line x1="5" y1="9.5" x2="2" y2="9.5" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round"/>
            <line x1="5" y1="12" x2="2.5" y2="13" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round"/>
            <line x1="11" y1="7" x2="13.5" y2="6" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round"/>
            <line x1="11" y1="9.5" x2="14" y2="9.5" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round"/>
            <line x1="11" y1="12" x2="13.5" y2="13" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round"/>
        </svg>
    );
}

// mailto: links have no mechanism to attach a file at all (true of every mail client, not a VS
// Code limitation) - so an attached image can't be included in the email automatically. Instead,
// each one gets its own "Copy" button in the confirmation step below, so the user can paste it
// (Ctrl+V) into the message body themselves, the same way it likely got INTO this form in the
// first place.
async function copyImageToClipboard(image: AttachedImage): Promise<void> {
    const blob = await (await fetch(image.dataUrl)).blob();
    await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
}

function buildMailtoUrl(params: { name: string, email: string, feedbackType: FeedbackType, title: string, description: string, imageCount: number }): string {
    const typeLabel = params.feedbackType === 'bug' ? 'Forge Bug Report' : 'Forge Feature Request';
    const bodyLines = [
        `Type: ${typeLabel}`,
        params.name ? `Name: ${params.name}` : null,
        params.email ? `Follow-up email: ${params.email}` : null,
        '',
        params.description,
        params.imageCount > 0 ? '\n(Screenshot(s) to follow - pasted separately, since email links can\'t attach files.)' : null,
    ].filter((line): line is string => line !== null);

    return `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent(`[${typeLabel}] ${params.title}`)}&body=${encodeURIComponent(bodyLines.join('\n'))}`;
}

function FeedbackModal(props: { onClose: () => void }) {
    const { accentColor, accentTextColor } = useThemeStore();
    const [name, setName] = useState('');
    const [email, setEmail] = useState('');
    const [feedbackType, setFeedbackType] = useState<FeedbackType | null>(null);
    const [title, setTitle] = useState('');
    const [description, setDescription] = useState('');
    const [images, setImages] = useState<AttachedImage[]>([]);
    const [submitted, setSubmitted] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        const onKeyDown = (evt: KeyboardEvent) => {
            if (evt.key === 'Escape') props.onClose();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [props.onClose]);

    const addImageFile = (file: File) => {
        if (!file.type.startsWith('image/')) return;
        const reader = new FileReader();
        reader.onload = () => {
            if (typeof reader.result === 'string') {
                const filename = file.name || `screenshot-${Date.now()}.png`;
                setImages(prev => [...prev, { filename, dataUrl: reader.result as string }]);
            }
        };
        reader.readAsDataURL(file);
    };

    const onPaste = (evt: ClipboardEvent<HTMLTextAreaElement>) => {
        for (const item of evt.clipboardData.items) {
            if (item.type.startsWith('image/')) {
                const file = item.getAsFile();
                if (file) addImageFile(file);
            }
        }
    };

    const onDrop = (evt: DragEvent<HTMLTextAreaElement>) => {
        evt.preventDefault();
        for (const file of Array.from(evt.dataTransfer.files)) {
            addImageFile(file);
        }
    };

    const onFilePick = (evt: ChangeEvent<HTMLInputElement>) => {
        for (const file of Array.from(evt.target.files ?? [])) {
            addImageFile(file);
        }
        evt.target.value = '';
    };

    const canSubmit = feedbackType !== null && title.trim().length > 0 && description.trim().length > 0;
    // window.open()/location navigation doesn't reach an OS handler from inside a webview - it's
    // rendered in a sandboxed iframe that blocks script-triggered navigation/popups outright. A
    // real <a href="mailto:..."> click is what VS Code's webview host actually intercepts and
    // hands off to the OS's default mail client (with a trust prompt the first time) - so Send
    // below is a genuine link, not a button with a click handler that tries to navigate itself.
    const mailtoUrl = canSubmit
        ? buildMailtoUrl({ name: name.trim(), email: email.trim(), feedbackType, title: title.trim(), description: description.trim(), imageCount: images.length })
        : undefined;

    return (
        <div style={{ position: 'fixed', inset: 0, zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <div style={{ position: 'fixed', inset: 0, background: 'rgba(0, 0, 0, 0.65)' }} onClick={props.onClose}/>
            <div style={{
                position: 'relative',
                width: 420,
                maxWidth: '90vw',
                maxHeight: '85vh',
                overflowY: 'auto',
                background: PANEL_BG,
                border: `1px solid ${accentColor}`,
                borderRadius: 6,
                padding: 16,
                boxSizing: 'border-box',
                boxShadow: '0 8px 24px rgba(0, 0, 0, 0.5)',
                fontFamily: UI_FONT,
            }}>
                {submitted
                    ? <FeedbackDoneStep images={images} onClose={props.onClose}/>
                    : (
                        <>
                            <div style={{ color: accentTextColor, fontSize: 14, fontWeight: 700, marginBottom: 12 }}>Report a Bug / Request a Feature</div>

                            <FeedbackField label="Name (optional)">
                                <FeedbackTextInput value={name} onChange={setName} placeholder="Your name"/>
                            </FeedbackField>
                            <FeedbackField label="Follow-up email (optional)">
                                <FeedbackTextInput value={email} onChange={setEmail} placeholder="you@example.com" type="email"/>
                            </FeedbackField>

                            <FeedbackField label="Type">
                                <div style={{ display: 'flex', gap: 6 }}>
                                    <TypeToggleButton label="Bug" selected={feedbackType === 'bug'} onClick={() => setFeedbackType('bug')}/>
                                    <TypeToggleButton label="Feature Request" selected={feedbackType === 'feature'} onClick={() => setFeedbackType('feature')}/>
                                </div>
                            </FeedbackField>

                            <FeedbackField label="Title">
                                <FeedbackTextInput value={title} onChange={setTitle} placeholder="Short summary - appears in the email subject"/>
                            </FeedbackField>

                            <FeedbackField label="Description">
                                <textarea
                                    value={description}
                                    onChange={(evt) => setDescription(evt.target.value)}
                                    onPaste={onPaste}
                                    onDrop={onDrop}
                                    onDragOver={(evt) => evt.preventDefault()}
                                    placeholder="What happened, or what would you like to see? Paste (Ctrl+V) or drag in a screenshot."
                                    rows={6}
                                    style={{
                                        width: '100%',
                                        boxSizing: 'border-box',
                                        background: '#252526',
                                        color: TEXT,
                                        border: BORDER,
                                        borderRadius: 4,
                                        padding: 8,
                                        fontFamily: UI_FONT,
                                        fontSize: 12,
                                        resize: 'vertical',
                                    }}
                                />
                            </FeedbackField>

                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
                                <input ref={fileInputRef} type="file" accept="image/*" multiple onChange={onFilePick} style={{ display: 'none' }}/>
                                <ModalActionButton label="Attach image" onClick={() => fileInputRef.current?.click()}/>
                                {images.map((image, i) => (
                                    <ImageThumbnail key={i} image={image} onRemove={() => setImages(prev => prev.filter((_, idx) => idx !== i))}/>
                                ))}
                            </div>

                            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                                <ModalActionButton label="Cancel" onClick={props.onClose}/>
                                <ModalActionButton label="Send" accent disabled={!canSubmit} href={mailtoUrl} onClick={() => setSubmitted(true)}/>
                            </div>
                        </>
                    )
                }
            </div>
        </div>
    );
}

function FeedbackDoneStep(props: { images: AttachedImage[], onClose: () => void }) {
    const { accentTextColor } = useThemeStore();
    return (
        <>
            <div style={{ color: accentTextColor, fontSize: 14, fontWeight: 700, marginBottom: 8 }}>Thanks!</div>
            <div style={{ color: TEXT, fontSize: 12, lineHeight: 1.5, marginBottom: 14 }}>
                Your email client should now have a draft ready to send.
                {props.images.length > 0 && ' Email links can\'t attach files automatically - use Copy below for each screenshot, then paste (Ctrl+V) it into the message before sending.'}
            </div>
            {props.images.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 14 }}>
                    {props.images.map((image, i) => (
                        <CopyImageRow key={i} image={image}/>
                    ))}
                </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <ModalActionButton label="Close" accent onClick={props.onClose}/>
            </div>
        </>
    );
}

function CopyImageRow(props: { image: AttachedImage }) {
    const [copied, setCopied] = useState(false);

    const onCopy = async () => {
        try {
            await copyImageToClipboard(props.image);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch {
            // Clipboard access can be denied by the environment - nothing further to do; the
            // user can still fall back to re-attaching the screenshot from disk manually.
        }
    };

    return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <img src={props.image.dataUrl} alt={props.image.filename} style={{ width: 32, height: 32, objectFit: 'cover', borderRadius: 4, border: BORDER }}/>
            <span style={{ color: TEXT, fontSize: 11, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{props.image.filename}</span>
            <ModalActionButton label={copied ? 'Copied' : 'Copy'} onClick={onCopy}/>
        </div>
    );
}

function ImageThumbnail(props: { image: AttachedImage, onRemove: () => void }) {
    return (
        <div style={{ position: 'relative', width: 40, height: 40, border: BORDER, borderRadius: 4, overflow: 'hidden' }}>
            <img src={props.image.dataUrl} alt={props.image.filename} style={{ width: '100%', height: '100%', objectFit: 'cover' }}/>
            <button
                onClick={props.onRemove}
                title="Remove"
                style={{ position: 'absolute', top: -4, right: -4, width: 14, height: 14, borderRadius: '50%', background: '#CC3E44', color: 'white', border: 'none', fontSize: 9, lineHeight: '14px', padding: 0, cursor: 'pointer' }}
            >×</button>
        </div>
    );
}

function FeedbackField(props: { label: string, children: ReactNode }) {
    return (
        <div style={{ marginBottom: 10 }}>
            <div style={{ color: DIM, fontSize: 11, fontFamily: UI_FONT, textTransform: 'uppercase', marginBottom: 4 }}>{props.label}</div>
            {props.children}
        </div>
    );
}

function FeedbackTextInput(props: { value: string, onChange: (value: string) => void, placeholder?: string, type?: string }) {
    return (
        <input
            type={props.type ?? 'text'}
            value={props.value}
            onChange={(evt) => props.onChange(evt.target.value)}
            placeholder={props.placeholder}
            style={{
                width: '100%',
                boxSizing: 'border-box',
                background: '#252526',
                color: TEXT,
                border: BORDER,
                borderRadius: 4,
                padding: '6px 8px',
                fontFamily: UI_FONT,
                fontSize: 12,
            }}
        />
    );
}

function TypeToggleButton(props: { label: string, selected: boolean, onClick: () => void }) {
    const { accentColor } = useThemeStore();
    const onAccentTextColor = getContrastColor(accentColor);
    return (
        <button
            onClick={props.onClick}
            style={{
                flex: 1,
                background: props.selected ? accentColor : 'transparent',
                color: props.selected ? onAccentTextColor : TEXT,
                border: props.selected ? `1px solid ${accentColor}` : BORDER,
                borderRadius: 4,
                padding: '6px 8px',
                fontSize: 12,
                fontFamily: UI_FONT,
                cursor: 'pointer',
            }}
        >
            {props.label}
        </button>
    );
}

// href, when set (and not disabled), renders as a genuine <a> instead of a <button> - a real link
// click is what VS Code's webview host actually intercepts and hands off to the OS for an
// external scheme like mailto:, unlike a button whose handler tries to navigate via JS.
function ModalActionButton(props: { label: string, onClick?: () => void, href?: string, accent?: boolean, disabled?: boolean }) {
    const { accentColor } = useThemeStore();
    const onAccentTextColor = getContrastColor(accentColor);
    const style = {
        display: 'inline-block',
        textDecoration: 'none',
        background: props.accent && !props.disabled ? accentColor : 'transparent',
        color: props.accent && !props.disabled ? onAccentTextColor : TEXT,
        border: props.accent && !props.disabled ? `1px solid ${accentColor}` : BORDER,
        borderRadius: 4,
        padding: '4px 10px',
        fontSize: 12,
        fontFamily: UI_FONT,
        cursor: props.disabled ? 'default' : 'pointer',
        opacity: props.disabled ? 0.5 : 1,
    };

    if (props.href && !props.disabled) {
        return <a href={props.href} onClick={props.onClick} style={style}>{props.label}</a>;
    }
    return (
        <button onClick={props.onClick} disabled={props.disabled} style={style}>
            {props.label}
        </button>
    );
}
