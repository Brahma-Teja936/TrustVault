import { useState } from "react";
import { Star } from "lucide-react";
import { favouriteService } from "../../services/favouriteService";
import { useToast } from "../../context/ToastContext";
import { extractErrorMessage } from "../../utils/format";

export function FavouriteButton({
  documentId,
  isFavourite = false,
  onToggle,
  size = "sm",
  showLabel = false,
}) {
  const toast = useToast();
  const [pending, setPending] = useState(false);

  const handleClick = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!documentId || pending) return;

    setPending(true);
    const nextState = !isFavourite;
    try {
      if (isFavourite) {
        await favouriteService.remove(documentId);
        toast.success("Removed from favourites.");
      } else {
        await favouriteService.add(documentId);
        toast.success("Added to favourites.");
      }
      onToggle?.(nextState);
    } catch (err) {
      toast.error(extractErrorMessage(err, "Unable to update favourites."));
    } finally {
      setPending(false);
    }
  };

  const iconSize = size === "md" ? "w-4 h-4" : "w-4 h-4";

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={pending}
      aria-label={isFavourite ? "Remove from favourites" : "Add to favourites"}
      aria-pressed={isFavourite}
      title={isFavourite ? "Remove from favourites" : "Add to favourites"}
      className={`inline-flex items-center gap-1.5 rounded-lg p-1.5 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${
        isFavourite
          ? "text-amber-500 hover:bg-amber-50"
          : "text-[#737373] hover:bg-[#F3F3F3] hover:text-amber-500"
      }`}
    >
      <Star
        className={`${iconSize} shrink-0 ${
          isFavourite ? "fill-amber-400 text-amber-500" : ""
        }`}
        strokeWidth={1.9}
      />
      {showLabel && (
        <span className="text-[#171717]">
          {isFavourite ? "Favourited" : "Favourite"}
        </span>
      )}
    </button>
  );
}
