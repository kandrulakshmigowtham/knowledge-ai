// A link that looks like a button (navigation inside the app).
export default function LinkButton({ href, variant = 'primary', children, ...props }) {
  const classes =
    variant === 'primary'
      ? 'bg-indigo-600 text-white hover:bg-indigo-500'
      : 'bg-white text-slate-700 ring-1 ring-inset ring-slate-300 hover:bg-slate-50';

  return (
    <a
      href={href}
      className={`inline-flex items-center justify-center rounded-lg px-3.5 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 ${classes}`}
      {...props}
    >
      {children}
    </a>
  );
}
