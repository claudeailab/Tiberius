import Link from "next/link";
import { SearchX } from "lucide-react";
import { buttonVariants } from "@/components/ui/button-variants";
import { EmptyState } from "@/components/ui/empty-state";

// An address with nothing behind it: removed since, or never there
export const NotFound = () => <EmptyState icon={SearchX} title="This page isn't here" description="It may have been removed, or the address is wrong." action={<Link href="/" className={buttonVariants()}>Go to Home</Link>} />;
