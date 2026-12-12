import { Calendar, Pencil } from "lucide-react";
import { Modal } from "../common/Modal";
import { Avatar } from "../common/Avatar";
import { Button } from "../common/Button";
import { StatusBadge } from "../common/Badges";

function formatAccountDate(rawDate) {
  if (!rawDate) return "Unavailable";
  const parsed = new Date(rawDate);
  if (Number.isNaN(parsed.getTime())) return "Unavailable";
  return parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function ProfileInformationModal({
  open,
  user,
  photoUrl,
  onClose,
  onEditProfile,
}) {
  if (!user) return null;

  const displayName = user.full_name || user.name || user.email || "User";
  const accountTypeLabel = user.role === "ADMIN" ? "Admin" : "User";

  return (
    <Modal
      open={open}
      title="Profile Information"
      onClose={onClose}
      maxWidthClass="max-w-md"
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button type="button" onClick={onEditProfile}>
            <Pencil className="w-3.5 h-3.5" />
            Edit Profile
          </Button>
        </>
      }
    >
      <div className="flex flex-col items-center text-center space-y-3">
        <Avatar
          name={displayName}
          src={photoUrl}
          className="!h-24 !w-24 !text-2xl shadow-sm"
        />

        <div>
          <h4 className="text-lg font-semibold text-[#171717] break-words">
            {displayName}
          </h4>
          <p className="text-sm text-[#6B7280] mt-0.5 break-all">{user.email}</p>
        </div>

        <div>
          <StatusBadge status={user.is_active} />
        </div>

        <div className="w-full pt-3 mt-1 border-t border-[#EBEBEB] space-y-2 text-xs text-[#525252]">
          <p className="inline-flex items-center justify-center gap-1.5">
            <Calendar className="w-3.5 h-3.5 text-[#737373]" aria-hidden="true" />
            <span>Member since {formatAccountDate(user.created_at)}</span>
          </p>
          <p className="font-medium text-[#171717]">
            Account Type: {accountTypeLabel}
          </p>
        </div>
      </div>
    </Modal>
  );
}
