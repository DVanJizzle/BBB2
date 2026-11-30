import { Component, computed, inject, signal } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import {
  BandcampUnavailableError, ProfileNotFoundError, RateLimitedError, WishlistItem,
  WishlistService, WishlistUnavailableError, normalizeBandcampName
} from './wishlist.service';

/**
 * Loading text for big wishlists (loading indicator is shown above 500 albums),
 * or null if the wishlist is small enough to need none.
 */
export function loadingMessage(total: number): string | null {
  if (total > 1500) { return "Half of Bandcamp on that wishlist. This might take some time."; }
  if (total > 1000) { return "That's a lotta albums! This might take a few seconds."; }
  if (total > 500) { return "That's a big wishlist, my friend! Loading may take a little longer."; }
  return null;
}

interface Recommendation {
  link: string;
  coverUrl: string;
  albumTitle: string;
  artistName: string;
  playerUrl: SafeResourceUrl | null;
}

@Component({
  selector: 'app-root',
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App {
  private readonly wishlist = inject(WishlistService);
  private readonly sanitizer = inject(DomSanitizer);

  readonly title = 'Bandcamp Backlog Breaker';
  readonly labelText = signal('');
  readonly isRunning = signal(false);
  private readonly wishlistTotal = signal(0);
  readonly loadingText = computed(() => loadingMessage(this.wishlistTotal()));
  readonly recommendation = signal<Recommendation | null>(null);

  async onSubmit(event: Event, input: string): Promise<void> {
    event.preventDefault();
    await this.getUserWishlistData(input);
  }

  async getUserWishlistData(input: string): Promise<void> {
    if (this.isRunning()) {
      return;
    }

    this.isRunning.set(true);
    this.wishlistTotal.set(0);
    this.recommendation.set(null);
    this.labelText.set(this.methodRunningPhrases[Math.floor(Math.random() * this.methodRunningPhrases.length)]);

    try {
      const name = normalizeBandcampName(input);
      if (!name) {
        this.labelText.set("Something went wrong. You can find your Bandcamp name in the link of your profile page.");
        return;
      }

      const item = await this.wishlist.getRandomItem(name, total => this.wishlistTotal.set(total));
      this.recommendation.set(this.toRecommendation(item));
      this.labelText.set(this.successPhrases[Math.floor(Math.random() * this.successPhrases.length)]);
    }
    catch (e) {
      this.labelText.set(this.errorMessage(e));
    }
    finally {
      this.wishlistTotal.set(0);
      this.isRunning.set(false);
    }
  }

  private toRecommendation(item: WishlistItem): Recommendation {
    const type = item.tralbum_type === "t" ? "track" : "album";
    return {
      link: item.item_url,
      coverUrl: item.item_art_url ?? "",
      albumTitle: item.item_title ?? "",
      artistName: item.band_name ?? "",
      // tralbum_id is validated as an integer by the wishlist service
      playerUrl: this.sanitizer.bypassSecurityTrustResourceUrl(
        `https://bandcamp.com/EmbeddedPlayer/${type}=${item.tralbum_id}/size=large/bgcol=ffffff/linkcol=1da0c3/tracklist=false/artwork=none/transparent=true/`)
    };
  }

  private errorMessage(e: unknown): string {
    if (e instanceof ProfileNotFoundError) {
      return "We couldn't find this profile. Check the name in your Bandcamp profile link (bandcamp.com/your-name).";
    }
    if (e instanceof WishlistUnavailableError) {
      return "This wishlist is empty or private. Make it public in your Bandcamp settings and try again.";
    }
    if (e instanceof RateLimitedError) {
      const wait = e.retryAfterSeconds;
      return wait
        ? `Whoa, slow down! Too many requests. Please try again in ${wait} second${wait === 1 ? "" : "s"}.`
        : "Whoa, slow down! Too many requests. Please wait a minute and try again.";
    }
    if (e instanceof BandcampUnavailableError) {
      return "Bandcamp is not answering our request right now. Please try again later.";
    }
    return "Something went wrong. You can find your Bandcamp name in the link of your profile page.";
  }

methodRunningPhrases = [
  "Spin the wheel!",
  "TGIBF",
  "This is what I'll spend my wife's boyfriend's allowance on.",
  "Here comes the music.",
  "Warming up the vocal chords.",
  "It's not gambling, if you always win.",
  "Stringing the bass.",
  "Reassembling the orchestra.",
  "This is the one, I can feel it.",
  "*Plays Epic drum fill*",
  "That's some wild stuff you got on here 👀",
  "So you like music? Name every song.",
  "Can you feel the excitement!",
  "Looking for that one album you forgot you put on your wishlist.",
  "Country roads...",
  "Today's avant-garde is tomorrow's 'ahead of their time'.",
  "And Roll.",
  "Getting ready to name three songs.",
  "There's no way out now.",
  "Please don't push the button so hard, he's a bit touchy.",
  "Don't you wanna invite me for dinner before you touch me like that?",
  "Uniting the swifties for a crusade.",
  "Checking if they got cancelled.",
  "Push me again, I dare you.",
  "Recalibrating the snarky remark matrix.",
  "Pretending like this does something.",
  "Googling the difference between a violin and cello.",
  "Stealing your credit card info.",
  "Rummaging through the backlog.",
  "Dusting of the ol' trumpet.",
  "Oiling up the saxophone.",
  "Practicing solos.",
  "Finding a way to recommend Vektor to you.",
  "You get an album, and you get an album AND YOU GET AN ALBUM.",
  "It always pays to shoot your shot.",
  "Acting like any of this is actually random.",
  "Sneakily adding items to your wishlist.",
  "Stealthily removing stuff from your wishlist.",
  "Judging your taste.",
  "Coming up with clever insults for your favorite genre.",
  "Hippin' n' hoppin'.",
  "*Cracks fingers*",
  "Firing up the keyboard.",
  "Fingering the piano.",
  "Ascertaining the worst possible thing to recommend.",
  "Let your fate take the reins.",
  "Turning the wall of death into a wall of live, laugh, love.",
  "Pressing that button is the pesto to my spaghetti code.",
  "Deflecting ethical concerns.",
  "So, you want something, huh? What's in it for me?",
  "~Musing~",
  "Reflecting on a better time in my life.",
  "What do you call the upper echelon of the underground? Souterrain?",
  "Pretending like I care about that video you took at the concert.",
  "By pushing that button you have agreed to participate in an invasion of France under my command.",
  "I know, thinking is scary. Good thing you're giving it in my trustworthy hands.",
  "I'll never show ads, because I'm too incompetent to implement them.",
  "Powered by AI - Absolute Incompetence.",
  "Eyo ChatGPT, help a fellah out here.",
  "Bankruptcy incoming.",
  "Gamble Ramble Bramble Shmamble",
  "I swear to god if you come here from Instagram music...",
  "I usually play this with 50 bucks or 5 spins.",
  "There's still time to close your browser.",
  "Making sure your account gets banned.",
  "OOOOOOOOOOOOOOH Who lives in a pineapple under the sea?",
  "3 choruses, 3 minutes times 12. Anything else?",
  "Consulting the oracle.",
  "Maidenless wishlist.",
  "So this is what you wanna do with your evening?",
  "Made with the knowledge of having a superior taste in music.",
  "No Patrick, clapping cheeks is not an instrument.",
  "MOMMA UUUuuuuUUUUUUH",
  "Oh, somebody actually clicked on the button. Uh oh, this is awkward.",
  "I am an instrument of music!",
  "Instrumenting your day with good vibes.",
  "If you think about it, a triangle is actually an equiliteral triangle",
  "What do you mean 4/4??? That's just 1.",
  "Exorcising the ghost that is haunting your wishlist.",
  "Algorithming...",
  "Giving you a smooch.",
  "So, what are you doing after this?"
]

successPhrases = [
  "It could be worse, I guess...",
  "I don't care what it is as long as it's not a podcast.",
  "Maybe you should use that money to pay your rent...",
  "Album of the century right here!",
  "We should boycott solo artists, it's called BANDcamp after all.",
  "I sincerely hope that's free jazz.",
  "I'm more of a technical dissonant avant-garde jazz-infused Scandinavian black metal type of guy, but you do you.",
  "People actually listen to this?",
  "It's only pop music if it's popular.",
  "Poser.",
  "I listened to them before they became popular.",
  "Sellouts.",
  "They're just jamming, right?",
  "If you like their music, write them a nice comment.",
  "I'd go straight for the LP.",
  "Thank you, thank you! You're the greatest audience tonight!",
  "Classyyy",
  "That's a real bop.",
  "Music went downhill after the Beatles anyway.",
  "I'm feeling a light 0.",
  "10/10",
  "Your wishlist is like a sewer: What you get out of it depends on what you put into it.",
  "I mean, you put that on your wishlist.",
  "That's the best I could find.",
  "Someone's got taste!",
  "They just don't make music like they used to.",
  "Maybe you should check out Soundcloud.",
  "A hidden gem.",
  "Well, look what the dog dragged in.",
  "Mid.",
  "Dolly did it better.",
  "It's not wasting money, it's an investment in your mental health.",
  "At least they've got potential.",
  "Your child's going hungry for THIS?",
  "I'd be disappointed too.",
  "Is that a TikTok trend?",
  "Profile→Settings→Fan→Scroll down→Termination",
  "I thought they split up after the lead guitarist slept with the vocalist's wife.",
  "At least it's music.",
  "This is being slept on like a fluffy pillow.",
  "Let's just call it alternative 'music'.",
  "Criminally underrated.",
  "Muh sweet merch.",
  "Music is like a drug, but I can tell the kids it's cool.",
  "Slay.",
  "Cringe.",
  "Edgy.",
  "I just stole your credit card info.",
  "That artwork is killer.",
  "Killer tune.",
  "CaSsEtTeS aRe So ReTrO.",
  "Accustically challenged.",
  "You brought this upon yourself.",
  "Well, well, well, if it isn't the consequences of my own actions.",
  "Oh woe...",
  "I'm like a DJ but read backwards.",
  "*Slaps knee* Welp, I'mma head out.",
  "THE ORACLE HATH SPOKEN!!!",
  "Back in my day, we used to beat people up for listening to this stuff.",
  "I saw them live with that other band last year in March.",
  "No takesies backsies.",
  "Problematic.",
  "There's so much great music all around the world (even France).",
  "Like a fire in Vermont: A Barnburner.",
  "Backlog 'Bangers Only' Breaker.",
  "Like a fire in Liechtenstein: A Barnburner.",
  "Backlog 'Bangers Only' Breaker, am I right?.",
  "That was just a test spin, right?",
  "AGAIN!",
  "If you close the tab right now, I won't tell a soul about this.",
  "It, like, totally, like, breaks your backlog 'n stuff.",
  "Gamin.",
  "Oh, you like progressive music? OK, Liberal.",
  "Music is like a key to the soul, but you better keep that door shut.",
  "Let's make a deal: You give me the newest Taylor tea, and I'll give you an extra spin.",
  "If you played this at work, would your co-workers enjoy it?",
  "Ahagagagaga.",
  "muisc",
  "Maybe you should send me that money instead.",
  "BAA - I'm a sheep.",
  "Think about everything you've done in your life, every descision you made and where you went wrong to land on this.",
  "I got big bops and I cannot lie.",
  "Did I just recommend the hit of the summer?",
  "Soundcloud Stockpile Smasher anyone?",
  "~Look at this photograph~. Wait, we don't have images yet.",
  "Recommend me something I end up liking and you get THREE FREE SPINS.",
  "Chat, is this based?",
  "Grok, describe this music so I don't have to listen to it.",
  "You now owe me your firstborn.",
  "Didn't they use this as an entrance theme in the WWE?",
  "Thank you for supporting artists.",
  "With how supreme your taste is, I imagine you like pineapple on your pizza too?",
  "Pling Pling Plong Plong.",
  "They should use that as an anime opening.",
  "I have no tact.",
  "It's not a prank, bro.",
  "Yes, hello, is this the taste police?",
  "Next round's on me!",
  "That shit allegros so hard, bro.",
  "This one's for the ladies.",
  "Deepest lore: My cats are called Grillmeister (f), Karl der Mittelgroße (f) and Willhelm (m).",
  "I like you.",
  "Would you kindly go for another spin?",
  "Eurovision Song Contest enjoyer-aah wishlist.",
  "This service is brought to you by a goddamn nerd with a shitty laptop.",
  "The ghost of bad taste haunted your wishlist but I exorcised it.",
  "It's always fun to diversify your playlist!",
  "I'm playing this on my wedding.",
  "HE STUDIED THE ALGORITHM YOU FOOLS!",
  "Funky",
  "Hell yeah!",
  "Imagine you get in a car crash and this is what people hear when they rescue you.",
  "As the kids like to say: ROLF LEMAO.",
  "I just sold all you data to the Chinese Communist Party :)",
  "Make Black Metal, not love.", 
  ]
}
