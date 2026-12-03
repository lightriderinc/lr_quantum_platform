"use client";

import Link from "next/link";
import { MdSchema } from "react-icons/md";

export default function DashboardComposerLink() {

  return (
    <>
      <Link href="/composer" className="flex w-full cursor-pointer group">
        <div className="flex flex-col h-full w-full bg-gray-100 p-5 border border-gray-100 default-radius card-hover-primary gap-3">
          <MdSchema className="text-5xl text-gray-200 group-hover:text-[var(--brand-tertiary)] transition duration-150" />
          <h3 className="flex text-left gap-1 text-md font-medium">
            Try quantum composer
          </h3>
          <div className="flex text-left">
            <p className="text-sm text-gray-500">
              Create and edit quantum circuits.
            </p>
          </div>
        </div>
      </Link>

    </>
  );
}
